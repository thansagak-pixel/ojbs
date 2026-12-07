/* ==================================================================
   OJBS 2.3 — MPEG-TS → fragmented MP4 transmux for Media Source
   Extensions.
   ------------------------------------------------------------------
   Why this exists
   ---------------
   Bluesky publishes each video as an HLS playlist whose segments are
   MPEG-TS (Content-Type: video/mp2t, first byte 0x47). There is no
   progressive MP4 anywhere on that host: <dir>/video.mp4 answers 404
   for every variant. Chrome and Firefox cannot feed MPEG-TS to <video>
   and MSE rejects it, so the only way to play those bytes in the tab
   is to demux the transport stream and re-mux the elementary streams
   as fragmented MP4.

   Where it runs
   -------------
   In the browser, not on the server. Bluesky's manifest and segments
   are served with Access-Control-Allow-Origin: *, so the page can read
   them directly. Keeping the work here means not one byte of video
   passes through OJBS, which is the rule the project already states:
   "It does not cache media; every byte of video comes from the
   platform's own server."

   What it does not do
   -------------------
   It does not decrypt, does not strip or forge headers, and does not
   touch a stream the browser is not already allowed to read. Dailymotion
   is deliberately absent: its CDN requires a Dailymotion Referer and
   Origin before it answers, and pins CORS to its own origin, so playing
   it here would mean forging those headers. That is recorded in
   docs/COMPATIBILITY.md as the measured reason it stays a hand-off.

   Exposed as: window.OJBSHLS
   ================================================================== */
(function (global) {
  'use strict';

  var TS_PACKET = 188;

  /* ------------------------------------------------------------ bytes */
  function concat(list) {
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += list[i].length;
    var out = new Uint8Array(total), at = 0;
    for (i = 0; i < list.length; i++) { out.set(list[i], at); at += list[i].length; }
    return out;
  }

  function ascii(text) {
    var out = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }

  function u16(value) {
    var a = new Uint8Array(2);
    new DataView(a.buffer).setUint16(0, value & 0xffff);
    return a;
  }

  function u32(value) {
    var a = new Uint8Array(4);
    new DataView(a.buffer).setUint32(0, value % 4294967296);
    return a;
  }

  function u64(value) {
    var a = new Uint8Array(8);
    var view = new DataView(a.buffer);
    view.setUint32(0, Math.floor(value / 4294967296));
    view.setUint32(4, value % 4294967296);
    return a;
  }

  function box(type, parts) {
    var payload = concat(parts || []);
    var out = new Uint8Array(8 + payload.length);
    new DataView(out.buffer).setUint32(0, out.length);
    out.set(ascii(type), 4);
    out.set(payload, 8);
    return out;
  }

  function fullBox(type, version, flags, parts) {
    var head = new Uint8Array(4);
    head[0] = version;
    head[1] = (flags >> 16) & 0xff;
    head[2] = (flags >> 8) & 0xff;
    head[3] = flags & 0xff;
    return box(type, [head].concat(parts || []));
  }

  /* ------------------------------------------------------- TS demuxer */
  /* One pass over a segment's 188-byte packets. PAT gives the PMT PID,
     the PMT gives the elementary PIDs and their stream types, and the
     PES layer gives us whole access units with their presentation time. */

  function demuxSegment(buffer, state) {
    var bytes = new Uint8Array(buffer);
    var view = new DataView(buffer);
    var length = bytes.length;
    var offset = 0;

    /* Resync on the sync byte rather than trusting the first offset. */
    while (offset < length && bytes[offset] !== 0x47) offset++;

    var pes = state.pes;          /* pid -> {chunks: [], pts: 0} */

    for (; offset + TS_PACKET <= length; offset += TS_PACKET) {
      if (bytes[offset] !== 0x47) continue;

      var pid = ((bytes[offset + 1] & 0x1f) << 8) | bytes[offset + 2];
      var afc = (bytes[offset + 3] >> 4) & 0x03;
      var start = bytes[offset + 1] & 0x40 ? true : false;
      var payloadAt = offset + 4;

      if (afc === 2 || afc === 0) continue;          /* adaptation only */
      if (afc === 3) payloadAt = offset + 5 + bytes[offset + 4];
      if (payloadAt >= offset + TS_PACKET) continue;

      if (pid === 0) { readPat(bytes, payloadAt, offset + TS_PACKET, state); continue; }
      if (pid === state.pmtPid) { readPmt(bytes, payloadAt, offset + TS_PACKET, state); continue; }

      var kind = state.streams[pid];
      if (!kind) continue;

      if (start) {
        if (pes[pid] && pes[pid].chunks.length) {
          flushPes(pid, kind, pes[pid], state);
        }
        pes[pid] = { chunks: [], pts: 0, payloadBytes: 0 };
      }
      if (!pes[pid]) pes[pid] = { chunks: [], pts: 0, payloadBytes: 0 };

      var slice = bytes.subarray(payloadAt, offset + TS_PACKET);
      if (start) {
        var info = readPesHeader(slice);
        if (info) {
          pes[pid].pts = info.pts;
          pes[pid].payloadBytes = info.payloadBytes;
          pes[pid].chunks.push(slice.subarray(info.offset));
        }
      } else {
        pes[pid].chunks.push(slice);
      }
    }
  }

  function readPat(bytes, at, end, state) {
    if (at >= end) return;
    var section = at + 1 + bytes[at];                 /* pointer_field */
    if (section + 8 > end || bytes[section] !== 0x00) return;
    var sectionLength = ((bytes[section + 1] & 0x0f) << 8) | bytes[section + 2];
    var loopEnd = section + 3 + sectionLength - 4;    /* minus CRC32 */
    for (var p = section + 8; p + 4 <= loopEnd; p += 4) {
      var program = (bytes[p] << 8) | bytes[p + 1];
      if (program === 0) continue;                    /* network PID */
      state.pmtPid = ((bytes[p + 2] & 0x1f) << 8) | bytes[p + 3];
      return;
    }
  }

  function readPmt(bytes, at, end, state) {
    if (at >= end) return;
    var section = at + 1 + bytes[at];
    if (section + 12 > end || bytes[section] !== 0x02) return;
    var sectionLength = ((bytes[section + 1] & 0x0f) << 8) | bytes[section + 2];
    var loopEnd = section + 3 + sectionLength - 4;
    var programInfoLength = ((bytes[section + 10] & 0x0f) << 8) | bytes[section + 11];
    var p = section + 12 + programInfoLength;
    while (p + 5 <= loopEnd) {
      var streamType = bytes[p];
      var elementaryPid = ((bytes[p + 1] & 0x1f) << 8) | bytes[p + 2];
      var esInfoLength = ((bytes[p + 3] & 0x0f) << 8) | bytes[p + 4];
      if (streamType === 0x1b) state.streams[elementaryPid] = 'video';
      else if (streamType === 0x0f) state.streams[elementaryPid] = 'audio';
      p += 5 + esInfoLength;
    }
  }

  function readPesHeader(slice) {
    if (slice.length < 9) return null;
    if (slice[0] !== 0x00 || slice[1] !== 0x00 || slice[2] !== 0x01) return null;
    var flags = slice[7];
    var headerLength = slice[8];
    /* A non-zero packet_length counts every byte after the length field.
       Transport packets are padded to 188 bytes, so without this the last
       NAL of a PES carries filler the decoder then rejects. */
    var packetLength = (slice[4] << 8) | slice[5];
    var payloadBytes = packetLength ? 6 + packetLength - (9 + headerLength) : 0;
    var pts = 0;
    if ((flags & 0x80) && slice.length >= 14) {
      /* 33-bit PTS, spread over five bytes with marker bits between. */
      pts = ((slice[9] & 0x0e) * 1073741824) +
            ((slice[10] & 0xff) << 22) +
            ((slice[11] & 0xfe) << 14) +
            ((slice[12] & 0xff) << 7) +
            ((slice[13] & 0xfe) >> 1);
    }
    return { offset: 9 + headerLength, pts: pts, payloadBytes: payloadBytes > 0 ? payloadBytes : 0 };
  }

  function flushPes(pid, kind, entry, state) {
    var payload = concat(entry.chunks);
    entry.chunks = [];
    if (entry.payloadBytes && payload.length > entry.payloadBytes) {
      payload = payload.subarray(0, entry.payloadBytes);
    }
    if (!payload.length) return;
    if (kind === 'video') pushVideo(payload, entry.pts, state);
    else pushAudio(payload, state);
  }

  /* -------------------------------------------- H.264 Annex-B to AVCC */
  /* Transport streams carry NAL units separated by 00 00 01 start codes.
     MP4 wants each unit prefixed with its length as a 32-bit integer, so
     the same bytes are re-framed and the SPS/PPS pair is lifted out for
     the avcC configuration record. */

  function annexBToAvcc(payload, state) {
    var units = [];
    var i = 0;
    var length = payload.length;
    /* Record where each start code begins and where its NAL body begins.
       The end of one unit is the start of the next code, so nothing has to
       be scanned back over zeros and no trailing zero is mistaken for
       payload. */
    var starts = [];

    while (i + 3 <= length) {
      if (payload[i] === 0 && payload[i + 1] === 0 && payload[i + 2] === 1) {
        starts.push({ head: i, body: i + 3 });
        i += 3;
      } else if (i + 4 <= length && payload[i] === 0 && payload[i + 1] === 0 &&
                 payload[i + 2] === 0 && payload[i + 3] === 1) {
        starts.push({ head: i, body: i + 4 });
        i += 4;
      } else {
        i++;
      }
    }
    if (!starts.length) return null;

    var key = false;
    var out = [];
    for (var s = 0; s < starts.length; s++) {
      var from = starts[s].body;
      var to = s + 1 < starts.length ? starts[s + 1].head : length;
      if (to <= from) continue;
      var nalType = payload[from] & 0x1f;
      var unit = payload.subarray(from, to);
      if (nalType === 7) { state.sps = unit; continue; }
      if (nalType === 8) { state.pps = unit; continue; }
      if (nalType === 9) continue;                 /* access unit delimiter */
      if (nalType === 5) key = true;
      out.push(u32(unit.length), unit);
    }
    if (!out.length) return null;
    return { data: concat(out), key: key };
  }

  /* Width and height belong to the sequence parameter set, not to the
     playlist's RESOLUTION tag, which a variant is allowed to omit. Reading
     them here also picks up the cropping rectangle, so a 720x964 stream is
     not reported as its 720x960 macroblock grid. */

  function bitReader(bytes) {
    var pos = 0;
    return {
      bit: function () {
        var byte = bytes[pos >> 3];
        if (byte === undefined) return 0;
        var value = (byte >> (7 - (pos & 7))) & 1;
        pos++;
        return value;
      },
      bits: function (count) {
        var value = 0;
        for (var i = 0; i < count; i++) value = (value << 1) | this.bit();
        return value;
      },
      ue: function () {
        var zeros = 0;
        while (this.bit() === 0) {
          zeros++;
          if (zeros > 32) return 0;
        }
        return zeros ? ((1 << zeros) - 1) + this.bits(zeros) : 0;
      },
      se: function () {
        var value = this.ue();
        return value & 1 ? (value + 1) >> 1 : -(value >> 1);
      }
    };
  }

  var HIGH_PROFILE = [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135];

  function spsDimensions(sps) {
    if (!sps || sps.length < 8) return null;
    try {
      var reader = bitReader(sps.subarray(1));   /* skip the NAL header byte */
      var profile = reader.bits(8);
      reader.bits(8);                            /* constraint flags */
      reader.bits(8);                            /* level_idc */
      reader.ue();                               /* seq_parameter_set_id */

      var chromaFormat = 1;
      if (HIGH_PROFILE.indexOf(profile) !== -1) {
        chromaFormat = reader.ue();
        if (chromaFormat === 3) reader.bit();    /* separate_colour_plane */
        reader.ue();                             /* bit_depth_luma_minus8 */
        reader.ue();                             /* bit_depth_chroma_minus8 */
        reader.bit();                            /* qpprime_y_zero_transform_bypass */
        if (reader.bit()) {                      /* seq_scaling_matrix_present */
          var lists = chromaFormat === 3 ? 12 : 8;
          for (var i = 0; i < lists; i++) {
            if (!reader.bit()) continue;         /* seq_scaling_list_present */
            var size = i < 6 ? 16 : 64;
            var last = 8, next = 8;
            for (var j = 0; j < size; j++) {
              if (next !== 0) next = (last + reader.se() + 256) % 256;
              last = next === 0 ? last : next;
            }
          }
        }
      }

      reader.ue();                               /* log2_max_frame_num_minus4 */
      var orderType = reader.ue();
      if (orderType === 0) reader.ue();          /* log2_max_pic_order_cnt_lsb_minus4 */
      else if (orderType === 1) {
        reader.bit();                            /* delta_pic_order_always_zero */
        reader.se();                             /* offset_for_non_ref_pic */
        reader.se();                             /* offset_for_top_to_bottom_field */
        var cycle = reader.ue();
        for (var c = 0; c < cycle; c++) reader.se();
      }

      reader.ue();                               /* max_num_ref_frames */
      reader.bit();                              /* gaps_in_frame_num_allowed */
      var widthMbs = reader.ue() + 1;
      var heightUnits = reader.ue() + 1;
      var frameMbsOnly = reader.bit();
      if (!frameMbsOnly) reader.bit();           /* mb_adaptive_frame_field */
      reader.bit();                              /* direct_8x8_inference */

      var cropLeft = 0, cropRight = 0, cropTop = 0, cropBottom = 0;
      if (reader.bit()) {                        /* frame_cropping */
        cropLeft = reader.ue();
        cropRight = reader.ue();
        cropTop = reader.ue();
        cropBottom = reader.ue();
      }

      var subWidth = chromaFormat === 1 || chromaFormat === 2 ? 2 : 1;
      var subHeight = chromaFormat === 1 ? 2 : 1;
      var width = widthMbs * 16 - (cropLeft + cropRight) * subWidth;
      var height = (2 - frameMbsOnly) * heightUnits * 16 -
                   (cropTop + cropBottom) * subHeight * (2 - frameMbsOnly);
      if (width <= 0 || height <= 0) return null;
      return { width: width, height: height };
    } catch (err) {
      return null;
    }
  }

  function pushVideo(payload, pts, state) {
    var framed = annexBToAvcc(payload, state);
    if (!framed) return;
    if (!state.video) state.video = { samples: [], timescale: 90000 };
    state.video.samples.push({ data: framed.data, key: framed.key, pts: pts });
  }

  /* ---------------------------------------------------- AAC out of ADTS */
  var SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000,
                      22050, 16000, 12000, 11025, 8000, 7350];

  function pushAudio(payload, state) {
    var i = 0;
    var length = payload.length;
    while (i + 7 <= length) {
      if (payload[i] !== 0xff || (payload[i + 1] & 0xf0) !== 0xf0) { i++; continue; }
      var profile = (payload[i + 2] >> 6) & 0x03;
      var rateIndex = (payload[i + 2] >> 2) & 0x0f;
      var channels = ((payload[i + 2] & 0x01) << 2) | ((payload[i + 3] >> 6) & 0x03);
      var frameLength = ((payload[i + 3] & 0x03) << 11) |
                        (payload[i + 4] << 3) |
                        ((payload[i + 5] >> 5) & 0x07);
      var headerLength = (payload[i + 1] & 0x01) ? 7 : 9;
      if (frameLength <= headerLength || i + frameLength > length) break;

      if (!state.audio) {
        var sampleRate = SAMPLE_RATES[rateIndex] || 44100;
        var asc = ((profile + 1) << 11) | (rateIndex << 7) | (channels << 3);
        state.audio = {
          samples: [],
          timescale: sampleRate,
          channels: channels || 2,
          asc: new Uint8Array([(asc >> 8) & 0xff, asc & 0xff]),
          sampleRate: sampleRate
        };
      }
      state.audio.samples.push({
        data: payload.subarray(i + headerLength, i + frameLength),
        key: true,
        pts: 0
      });
      i += frameLength;
    }
  }

  /* ------------------------------------------------------- fMP4 muxer */
  /* Two boxes matter. moov is written once and describes both tracks;
     each segment then contributes a moof/mdat pair whose trun carries
     the per-sample duration, size and flags. */

  function matrix() {
    return concat([u32(0x00010000), u32(0), u32(0),
                   u32(0), u32(0x00010000), u32(0),
                   u32(0), u32(0), u32(0x40000000)]);
  }

  function descriptor(tag, parts) {
    var payload = concat(parts);
    var length = payload.length;
    var head;
    if (length < 0x80) {
      head = new Uint8Array([tag, length]);
    } else if (length < 0x4000) {
      head = new Uint8Array([tag, 0x80 | (length >> 7), length & 0x7f]);
    } else {
      head = new Uint8Array([tag, 0x80 | (length >> 21), 0x80 | ((length >> 14) & 0x7f),
                             0x80 | ((length >> 7) & 0x7f), length & 0x7f]);
    }
    return concat([head, payload]);
  }

  function buildEsds(audio) {
    var dsi = descriptor(0x05, [audio.asc]);
    var dcd = descriptor(0x04, [
      new Uint8Array([0x40, 0x15, 0x00, 0x00, 0x00]),   /* AAC, audio stream */
      u32(0), u32(0),
      dsi
    ]);
    return fullBox('esds', 0, 0, [descriptor(0x03, [u16(1), new Uint8Array([0]), dcd])]);
  }

  function videoSampleEntry(state) {
    var sps = state.sps;
    var pps = state.pps;
    if (!sps || !pps) return null;
    var dims = spsDimensions(sps);
    if (dims) { state.width = dims.width; state.height = dims.height; }
    var avcC = box('avcC', [
      new Uint8Array([1, sps[1], sps[2], sps[3], 0xff, 0xe1]),
      u16(sps.length), sps,
      new Uint8Array([1]), u16(pps.length), pps
    ]);
    return box('avc1', [
      new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),          /* reserved + dri */
      new Uint8Array(16),
      u16(state.width || 0), u16(state.height || 0),
      u32(0x00480000), u32(0x00480000),
      u32(0), u16(1),
      new Uint8Array(32),                                /* compressorname */
      u16(0x0018), new Uint8Array([0xff, 0xff]),
      avcC
    ]);
  }

  function audioSampleEntry(state) {
    var audio = state.audio;
    return box('mp4a', [
      new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),
      new Uint8Array(8),
      u16(audio.channels || 2), u16(16),
      u16(0), u16(0),
      u32((audio.sampleRate || 44100) * 65536),
      buildEsds(audio)
    ]);
  }

  function emptyTable(type) {
    return fullBox(type, 0, 0, [u32(0)]);
  }

  function buildTrak(options) {
    /* tkhd v0: creation, modification, track_ID, reserved, duration is
       32-bit, then eight reserved bytes before layer/alternate_group.
       A 64-bit duration here shifts every later field by four. */
    var tkhd = fullBox('tkhd', 0, 3, [
      u32(0), u32(0), u32(options.id), u32(0), u32(0), new Uint8Array(8),
      u16(0), u16(0), u16(options.volume ? 0x0100 : 0), u16(0),
      matrix(),
      u32((options.width || 0) * 65536),
      u32((options.height || 0) * 65536)
    ]);

    var mdhd = fullBox('mdhd', 0, 0, [
      u32(0), u32(0), u32(options.timescale), u32(0), u16(0x55c4), u16(0)
    ]);

    var hdlr = fullBox('hdlr', 0, 0, [
      u32(0), ascii(options.handler), new Uint8Array(12), new Uint8Array([0])
    ]);

    var dinf = box('dinf', [fullBox('dref', 0, 0, [u32(1), fullBox('url ', 0, 1, [])])]);

    var media = options.handler === 'vide'
      ? fullBox('vmhd', 0, 1, [u16(0), u16(0), u16(0), u16(0)])
      : fullBox('smhd', 0, 0, [u16(0), u16(0)]);

    var stbl = box('stbl', [
      fullBox('stsd', 0, 0, [u32(1), options.entry]),
      emptyTable('stts'), emptyTable('stsc'), emptyTable('stco'),
      /* stsz is not a single-count table: it needs sample_size and
         sample_count, both zero for a fragmented track. */
      fullBox('stsz', 0, 0, [u32(0), u32(0)])
    ]);

    return box('trak', [
      tkhd, box('mdia', [mdhd, hdlr, box('minf', [media, dinf, stbl])])
    ]);
  }

  function buildInit(state) {
    var videoEntry = videoSampleEntry(state);
    var audioEntry = state.audio ? audioSampleEntry(state) : null;
    if (!videoEntry) return null;

    var mvhd = fullBox('mvhd', 0, 0, [
      u32(0), u32(0), u32(1000), u32(0),
      u32(0x00010000), u16(0x0100), u16(0),
      new Uint8Array(8),
      matrix(),
      new Uint8Array(24),
      u32(audioEntry ? 3 : 2)
    ]);

    var traks = [buildTrak({
      id: 1, timescale: 90000, handler: 'vide', entry: videoEntry,
      width: state.width || 0, height: state.height || 0, volume: false
    })];
    if (audioEntry) {
      traks.push(buildTrak({
        id: 2, timescale: state.audio.sampleRate, handler: 'soun', entry: audioEntry,
        width: 0, height: 0, volume: true
      }));
    }

    /* trex is a full box: version and flags come first, then the track
       defaults. Writing it as a plain box puts track_ID where the parser
       reads the version, and the whole init is refused. */
    var trex = [fullBox('trex', 0, 0, [u32(1), u32(1), u32(0), u32(0), u32(0)])];
    if (audioEntry) {
      trex.push(fullBox('trex', 0, 0, [u32(2), u32(1), u32(0), u32(0), u32(0)]));
    }

    return concat([
      box('ftyp', [ascii('iso5'), u32(512), ascii('iso5'), ascii('iso6'), ascii('mp41')]),
      box('moov', [mvhd].concat(traks).concat([box('mvex', trex)]))
    ]);
  }

  var FLAG_SYNC = 0x02000000;
  var FLAG_DELTA = 0x01010000;

  /* Fixed box sizes, so the moof length is known before it is written.
     That matters because each trun has to carry an absolute byte offset
     pointing past the moof and into the mdat that follows it. */
  var TFHD_SIZE = 16;                 /* 8 header + 4 version/flags + 4 track_id */
  var TFDT_SIZE = 20;                 /* 8 header + 4 version/flags + 8 base time */
  var TRUN_HEAD = 20;                 /* 8 header + 4 ver/flags + 4 count + 4 offset */
  var MFHD_SIZE = 16;
  var MOOF_HEAD = 8;
  var MDAT_HEAD = 8;

  function buildMoof(sequence, tracks) {
    var trafSizes = tracks.map(function (track) {
      return 8 + TFHD_SIZE + TFDT_SIZE + TRUN_HEAD + track.samples.length * 12;
    });

    var moofSize = MOOF_HEAD + MFHD_SIZE;
    for (var i = 0; i < trafSizes.length; i++) moofSize += trafSizes[i];

    var running = 0;
    var offsets = tracks.map(function (track, index) {
      var at = moofSize + MDAT_HEAD + running;
      running += track.byteLength;
      return at;
    });

    var mfhd = fullBox('mfhd', 0, 0, [u32(sequence)]);

    var trafs = tracks.map(function (track, index) {
      var tfhd = fullBox('tfhd', 0, 0x020000, [u32(track.id)]);
      var tfdt = fullBox('tfdt', 1, 0, [u64(track.baseTime)]);
      var entries = [];
      track.samples.forEach(function (sample) {
        entries.push(u32(sample.duration));
        entries.push(u32(sample.data.length));
        entries.push(u32(sample.key ? FLAG_SYNC : FLAG_DELTA));
      });
      var trun = fullBox('trun', 0, 0x000701,
                         [u32(track.samples.length), u32(offsets[index])].concat(entries));
      return box('traf', [tfhd, tfdt, trun]);
    });

    return box('moof', [mfhd].concat(trafs));
  }

  /* --------------------------------------------------- playlist parsing */
  function parsePlaylist(text, baseUrl) {
    var lines = String(text).split(/\r?\n/);
    var variants = [];
    var segments = [];
    var pending = null;

    /* A media playlist and a master playlist look alike until a URI line
       arrives: one names a segment, the other names a variant. The pending
       tag decides which, so a segment line is never mistaken for a variant
       when the playlist has no variants at all. */
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
        var bandwidth = /BANDWIDTH=(\d+)/.exec(line);
        var resolution = /RESOLUTION=(\d+)x(\d+)/.exec(line);
        pending = {
          variant: true,
          bandwidth: bandwidth ? parseInt(bandwidth[1], 10) : 0,
          width: resolution ? parseInt(resolution[1], 10) : 0,
          height: resolution ? parseInt(resolution[2], 10) : 0
        };
        continue;
      }

      if (line.indexOf('#EXTINF:') === 0) {
        var match = /#EXTINF:([0-9.]+)/.exec(line);
        pending = { variant: false, duration: match ? parseFloat(match[1]) : 6 };
        continue;
      }

      if (line.charAt(0) === '#') continue;

      if (pending && pending.variant) {
        pending.url = new URL(line, baseUrl).href;
        variants.push(pending);
      } else if (pending && pending.duration) {
        segments.push({ url: new URL(line, baseUrl).href, duration: pending.duration });
      }
      pending = null;
    }

    return { variants: variants, segments: segments };
  }

  function pickVariant(variants) {
    var best = null;
    for (var i = 0; i < variants.length; i++) {
      if (!best || variants[i].bandwidth > best.bandwidth) best = variants[i];
    }
    return best;
  }

  function hex2(value) {
    var text = (value & 0xff).toString(16);
    return text.length < 2 ? '0' + text : text;
  }

  function codecString(state) {
    var parts = [];
    if (state.sps) {
      parts.push('avc1.' + hex2(state.sps[1]) + hex2(state.sps[2]) + hex2(state.sps[3]));
    }
    if (state.audio) {
      parts.push('mp4a.40.' + (((state.audio.asc[0] >> 3) & 0x1f) || 2));
    }
    return parts.join(',');
  }

  function startSegment(state) {
    state.pes = {};
    state.video = { samples: [], timescale: 90000 };
    if (state.audio) state.audio.samples = [];
  }

  /* ------------------------------------------------------------ player */
  /* Appends segments in order, one at a time, and keeps a short lookahead
     so playback does not stall waiting for the network between segments. */

  function attach(videoEl, playlistUrl, options) {
    options = options || {};
    var destroyed = false;
    var objectUrl = null;
    var mediaSource = null;
    var sourceBuffer = null;
    var segments = [];
    var nextSegment = 0;
    var fetching = false;
    var state = {
      pmtPid: -1, streams: {}, pes: {},
      sps: null, pps: null, audio: null, video: null,
      width: 0, height: 0
    };
    var videoBase = 0;
    var audioBase = 0;
    var sequence = 0;

    function abort() {
      destroyed = true;
      if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} }
      if (mediaSource && mediaSource.readyState === 'open') {
        try { mediaSource.endOfStream(); } catch (e) {}
      }
    }

    function report(message) {
      if (options.onStatus) options.onStatus(message);
    }

    function fetchBuffer(url) {
      return fetch(url, { credentials: 'omit', mode: 'cors' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
          return response.arrayBuffer();
        });
    }

    function fetchText(url) {
      return fetch(url, { credentials: 'omit', mode: 'cors' })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
          return response.text();
        });
    }

    function append(bytes) {
      return new Promise(function (resolve, reject) {
        function done() {
          sourceBuffer.removeEventListener('updateend', done);
          sourceBuffer.removeEventListener('error', failed);
          resolve();
        }
        function failed() {
          sourceBuffer.removeEventListener('updateend', done);
          sourceBuffer.removeEventListener('error', failed);
          reject(new Error('MediaSource rejected a segment'));
        }
        sourceBuffer.addEventListener('updateend', done);
        sourceBuffer.addEventListener('error', failed);
        try {
          sourceBuffer.appendBuffer(bytes);
        } catch (err) {
          failed();
        }
      });
    }

    function evict() {
      /* Keep roughly a minute resident; the clips are short but this keeps
         a long one from growing without bound. */
      var buffered = sourceBuffer.buffered;
      if (!buffered.length) return;
      var start = buffered.start(0);
      var end = buffered.end(buffered.length - 1);
      if (end - start > 90) {
        try { sourceBuffer.remove(start, end - 60); } catch (e) {}
      }
    }

    function pump() {
      if (destroyed || fetching) return;
      if (!sourceBuffer || sourceBuffer.updating) return;
      if (nextSegment >= segments.length) {
        if (mediaSource && mediaSource.readyState === 'open') {
          try { mediaSource.endOfStream(); } catch (e) {}
        }
        return;
      }

      fetching = true;
      var index = nextSegment;
      var segment = segments[index];

      fetchBuffer(segment.url).then(function (buffer) {
        if (destroyed) return;
        startSegment(state);
        demuxSegment(buffer, state);

        var videoSamples = state.video.samples;
        if (!videoSamples.length) {
          nextSegment++;
          fetching = false;
          pump();
          return;
        }

        var videoTrack = {
          id: 1,
          samples: videoSamples.map(function (sample) {
            return {
              data: sample.data,
              key: sample.key,
              duration: Math.max(1, Math.round(segment.duration * 90000 / videoSamples.length))
            };
          }),
          baseTime: videoBase,
          byteLength: 0
        };
        videoTrack.byteLength = videoTrack.samples.reduce(function (n, s) { return n + s.data.length; }, 0);
        videoBase += Math.round(segment.duration * 90000);

        var tracks = [videoTrack];

        if (state.audio && state.audio.samples.length) {
          var audioTrack = {
            id: 2,
            samples: state.audio.samples.map(function (sample) {
              return { data: sample.data, key: true, duration: 1024 };
            }),
            baseTime: audioBase,
            byteLength: 0
          };
          audioTrack.byteLength = audioTrack.samples.reduce(function (n, s) { return n + s.data.length; }, 0);
          audioBase += audioTrack.samples.length * 1024;
          tracks.push(audioTrack);
        }

        var moof = buildMoof(++sequence, tracks);
        var parts = [moof, box('mdat', tracks.map(function (t) {
          return concat(t.samples.map(function (s) { return s.data; }));
        }))];

        nextSegment++;
        return append(concat(parts)).then(function () {
          fetching = false;
          evict();
          report(Math.round((nextSegment / segments.length) * 100));
          pump();
        });
      }).catch(function (err) {
        fetching = false;
        if (destroyed) return;
        if (options.onError) options.onError(err);
      });
    }

    function begin() {
      return fetchText(playlistUrl).then(function (masterText) {
        var master = parsePlaylist(masterText, playlistUrl);
        if (!master.variants.length) return { text: masterText, base: playlistUrl };
        var variant = pickVariant(master.variants);
        state.width = variant.width || 0;
        state.height = variant.height || 0;
        return fetchText(variant.url).then(function (text) {
          return { text: text, base: variant.url };
        });
      }).then(function (media) {
        var parsed = parsePlaylist(media.text, media.base);
        segments = parsed.segments;
        if (!segments.length) throw new Error('That playlist listed no segments');

        return fetchBuffer(segments[0].url).then(function (buffer) {
          startSegment(state);
          demuxSegment(buffer, state);
          var init = buildInit(state);
          if (!init) throw new Error('No H.264 video was found in that stream');
          return { init: init, first: buffer };
        });
      }).then(function (prepared) {
        var mime = 'video/mp4; codecs="' + codecString(state) + '"';
        if (!global.MediaSource || !global.MediaSource.isTypeSupported(mime)) {
          throw new Error('This browser cannot play that codec combination');
        }
        mediaSource = new MediaSource();
        objectUrl = URL.createObjectURL(mediaSource);
        videoEl.src = objectUrl;

        return new Promise(function (resolve, reject) {
          mediaSource.addEventListener('sourceopen', function () {
            try {
              sourceBuffer = mediaSource.addSourceBuffer(mime);
            } catch (err) {
              reject(err);
              return;
            }
            sourceBuffer.mode = 'segments';
            resolve();
          });
        }).then(function () {
          return append(prepared.init);
        }).then(function () {
          /* Segment 0 was already demuxed to build the init; rebuild its
             moof from the same samples rather than fetching it twice. */
          var videoSamples = state.video.samples;
          var videoTrack = {
            id: 1,
            samples: videoSamples.map(function (sample) {
              return {
                data: sample.data,
                key: sample.key,
                duration: Math.max(1, Math.round(segments[0].duration * 90000 / videoSamples.length))
              };
            }),
            baseTime: 0,
            byteLength: 0
          };
          videoTrack.byteLength = videoTrack.samples.reduce(function (n, s) { return n + s.data.length; }, 0);
          videoBase = Math.round(segments[0].duration * 90000);

          var tracks = [videoTrack];
          if (state.audio && state.audio.samples.length) {
            var audioTrack = {
              id: 2,
              samples: state.audio.samples.map(function (sample) {
                return { data: sample.data, key: true, duration: 1024 };
              }),
              baseTime: 0,
              byteLength: 0
            };
            audioTrack.byteLength = audioTrack.samples.reduce(function (n, s) { return n + s.data.length; }, 0);
            audioBase = audioTrack.samples.length * 1024;
            tracks.push(audioTrack);
          }

          var moof = buildMoof(++sequence, tracks);
          var mdat = box('mdat', tracks.map(function (t) {
            return concat(t.samples.map(function (s) { return s.data; }));
          }));
          nextSegment = 1;
          return append(concat([moof, mdat]));
        }).then(function () {
          videoEl.play().catch(function () {});
          pump();
        });
      });
    }

    var ready = begin();
    if (options.onError) ready.catch(options.onError);

    return { destroy: abort, ready: ready };
  }

  global.OJBSHLS = {
    attach: attach,
    parsePlaylist: parsePlaylist,
    buildInit: buildInit,
    buildMoof: buildMoof,
    demuxSegment: demuxSegment
  };

}(typeof window !== 'undefined' ? window : this));
