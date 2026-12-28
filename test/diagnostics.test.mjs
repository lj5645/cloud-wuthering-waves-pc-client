import test from "node:test";
import assert from "node:assert/strict";

import {
  formatSdpSummary,
  formatStatsSummary,
  summarizeSdp,
  summarizeStats,
} from "../src/diagnostics.mjs";

const SAMPLE_SDP = [
  "v=0",
  "o=- 123456 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0 1 2",
  "a=ice-lite",
  "a=ice-ufrag:secretufrag",
  "a=ice-pwd:secretpassword",
  "a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11",
  "m=video 9 UDP/TLS/RTP/SAVPF 102 103 47",
  "c=IN IP4 0.0.0.0",
  "a=mid:0",
  "a=sendrecv",
  "a=rtcp-mux",
  "a=setup:actpass",
  "a=rtpmap:102 H264/90000",
  "a=rtpmap:103 rtx/90000",
  "a=rtpmap:47 flexfec-03/90000",
  "a=candidate:1 1 udp 2122260223 192.168.1.50 50000 typ host generation 0",
  "a=candidate:2 1 udp 1686052607 203.0.113.5 60000 typ srflx raddr 192.168.1.50 rport 50000",
  "a=end-of-candidates",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111",
  "c=IN IP4 0.0.0.0",
  "a=mid:1",
  "a=sendrecv",
  "a=rtcp-mux",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1;stereo=1",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "a=mid:2",
  "a=sctp-port:5000",
].join("\r\n");

test("summarizeSdp extracts structure/codecs/candidate counts without addresses or credentials", () => {
  const summary = summarizeSdp(SAMPLE_SDP, { role: "offer" });
  assert.equal(summary.role, "offer");
  assert.equal(summary.bytes, SAMPLE_SDP.length);
  assert.equal(summary.bundle, true);
  assert.equal(summary.iceLite, true);
  assert.equal(summary.setup, "actpass");
  assert.deepEqual(summary.candidates, {
    total: 2,
    byProtocol: { udp: 2 },
    byType: { host: 1, srflx: 1 },
    byKey: { "host/udp": 1, "srflx/udp": 1 },
    endOfCandidates: 1,
  });
  assert.equal(summary.media.length, 3);
  const [video, audio, app] = summary.media;
  assert.equal(video.kind, "video");
  assert.equal(video.mid, "0");
  assert.equal(video.direction, "sendrecv");
  assert.equal(video.rtcpMux, true);
  assert.equal(video.setup, "actpass");
  assert.deepEqual(video.codecs, ["H264:102", "rtx:103", "flexfec:47"]);
  assert.equal(video.candidates.total, 2);
  assert.equal(audio.kind, "audio");
  assert.equal(audio.mid, "1");
  assert.deepEqual(audio.codecs, ["opus:111"]);
  assert.equal(audio.stereoOpus, true);
  assert.equal(audio.candidates.total, 0);
  assert.equal(app.kind, "application");
  assert.equal(app.mid, "2");
  assert.deepEqual(app.codecs, []);

  const serialized = JSON.stringify(summary);
  for (const secret of [
    "192.168.1.50",
    "203.0.113.5",
    "secretufrag",
    "secretpassword",
    "AA:BB:CC:DD",
    "127.0.0.1",
  ]) {
    assert.ok(!serialized.includes(secret), `summary leaked ${secret}`);
  }
});

test("formatSdpSummary renders compact media/codec/candidate structure", () => {
  const summary = summarizeSdp(SAMPLE_SDP, { role: "answer" });
  const text = formatSdpSummary(summary);
  assert.match(text, /^answer \d+B bundle=yes iceLite=yes setup=actpass cand=host\/udpx1,srflx\/udpx1 media=/);
  assert.match(text, /video:9 mid=0 sendrecv mux setup=actpass H264:102,rtx:103,flexfec:47 cand=host\/udpx1,srflx\/udpx1/);
  assert.match(text, /audio:9 mid=1 sendrecv mux opus:111 stereo=1/);
  assert.match(text, /application:9 mid=2 dir\?/);
  assert.ok(!text.includes("192.168.1.50"));
  assert.ok(!text.includes("203.0.113.5"));
  assert.ok(!text.includes("secretufrag"));

  const direct = formatSdpSummary(SAMPLE_SDP, { role: "offer" });
  assert.match(direct, /^offer \d+B bundle=yes/);
  const noCodec = summarizeSdp("v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n", { role: "offer" });
  assert.match(formatSdpSummary(noCodec), /video:9 dir\? no-codec/);
  assert.equal(formatSdpSummary("v=0\r\n", { role: "offer" }), "offer 5B bundle=no iceLite=no setup=- cand=0 media=none");
});

function statsReport() {
  return new Map([
    [
      "CP1",
      {
        id: "CP1",
        type: "candidate-pair",
        state: "succeeded",
        nominated: true,
        selected: true,
        bytesSent: 1234,
        bytesReceived: 9876,
        requestsSent: 5,
        responsesReceived: 5,
        currentRoundTripTime: 0.01234,
        localCandidateId: "LC1",
        remoteCandidateId: "RC1",
      },
    ],
    ["CP2", { id: "CP2", type: "candidate-pair", state: "waiting", nominated: false, localCandidateId: "LC1" }],
    ["CP3", { id: "CP3", type: "candidate-pair", state: "in-progress", nominated: false }],
    [
      "T1",
      {
        id: "T1",
        type: "transport",
        dtlsState: "connected",
        iceState: "connected",
        iceRole: "controlling",
        selectedCandidatePairId: "CP1",
        bytesSent: 100,
        bytesReceived: 200,
      },
    ],
    [
      "IV1",
      {
        id: "IV1",
        type: "inbound-rtp",
        kind: "video",
        packetsReceived: 100,
        bytesReceived: 50000,
        packetsLost: 2,
        framesReceived: 52,
        framesDecoded: 50,
        framesDropped: 1,
        totalDecodeTime: 1.25,
        totalProcessingDelay: 0.5,
        framesPerSecond: 59.94,
        frameWidth: 1920,
        frameHeight: 1080,
        jitter: 0.004,
        decoderImplementation: "ExternalDecoder",
      },
    ],
    [
      "IV2",
      {
        id: "IV2",
        type: "inbound-rtp",
        mediaType: "video",
        packetsReceived: 1,
        framesDecoded: 0,
      },
    ],
    [
      "IA1",
      {
        id: "IA1",
        type: "inbound-rtp",
        kind: "audio",
        packetsReceived: 40,
        bytesReceived: 8000,
        jitter: 0.01,
      },
    ],
    [
      "DC1",
      {
        id: "DC1",
        type: "data-channel",
        label: "welink",
        state: "open",
        messagesSent: 7,
        messagesReceived: 3,
        bytesSent: 700,
        bytesReceived: 300,
      },
    ],
    [
      "LC1",
      {
        id: "LC1",
        type: "local-candidate",
        protocol: "udp",
        candidateType: "host",
        address: "192.0.2.10",
        port: 55555,
        relatedAddress: "10.0.0.1",
      },
    ],
    [
      "RC1",
      {
        id: "RC1",
        type: "remote-candidate",
        protocol: "tcp",
        candidateType: "srflx",
        address: "198.51.100.20",
      },
    ],
    ["UNK", { id: "UNK", type: "codec", mimeType: "video/H264", sdpFmtpLine: "profile-level-id=640c1f" }],
  ]);
}

test("summarizeStats picks the active inbound stream and never copies addresses", () => {
  const summary = summarizeStats(statsReport());
  assert.equal(summary.total, 11);
  assert.equal(summary.candidatePairs.total, 3);
  assert.equal(summary.candidatePairs.nominated, 1);
  assert.equal(summary.candidatePairs.succeeded, 1);
  assert.equal(summary.candidatePairs.inProgress, 1);
  assert.equal(summary.candidatePairs.waiting, 1);
  assert.deepEqual(summary.candidatePairs.byState, { succeeded: 1, waiting: 1, "in-progress": 1 });
  assert.equal(summary.candidatePairs.selected.state, "succeeded");
  assert.equal(summary.candidatePairs.selected.nominated, true);
  assert.equal(summary.candidatePairs.selected.bytesReceived, 9876);
  assert.equal(summary.candidatePairs.selected.currentRoundTripTime, 0.012);
  assert.deepEqual(summary.transports, [
    {
      dtlsState: "connected",
      iceState: "connected",
      iceRole: "controlling",
      selectedCandidatePairId: true,
      bytesSent: 100,
      bytesReceived: 200,
    },
  ]);
  assert.equal(summary.inbound.video.framesReceived, 52);
  assert.equal(summary.inbound.video.framesDecoded, 50);
  assert.equal(summary.inbound.video.totalDecodeTime, 1.25);
  assert.equal(summary.inbound.video.totalProcessingDelay, 0.5);
  assert.equal(summary.inbound.video.frameWidth, 1920);
  assert.equal(summary.inbound.video.framesPerSecond, 59.94);
  assert.equal(summary.inbound.video.decoderImplementation, "ExternalDecoder");
  assert.equal(summary.inbound.audio.packetsReceived, 40);
  assert.equal(summary.dataChannels[0].label, "welink");
  assert.equal(summary.dataChannels[0].state, "open");
  assert.deepEqual(summary.candidates.local.byKey, { "host/udp": 1 });
  assert.deepEqual(summary.candidates.remote.byKey, { "srflx/tcp": 1 });

  const serialized = JSON.stringify(summary);
  for (const secret of ["192.0.2.10", "10.0.0.1", "198.51.100.20", "55555"]) {
    assert.ok(!serialized.includes(secret), `summary leaked ${secret}`);
  }
});

test("formatStatsSummary reports states, selected pair, inbound and data channel", () => {
  const text = formatStatsSummary(statsReport());
  assert.match(text, /^stats=11 pairs=3\[in-progress:1,succeeded:1,waiting:1,nominated=1\]/);
  assert.match(text, /selected=succeeded,nominated,selected tx=1234B rx=9876B req=5\/5/);
  assert.match(text, /transport\{ice=connected,dtls=connected,role=controlling,pair,tx=100B,rx=200B\}/);
  assert.match(text, /inbound\.video=\{pkts=100,bytes=50000,lost=2,frames=50,dropped=1,key=0,size=1920x1080,fps=59\.94,decoder=ExternalDecoder\}/);
  assert.match(text, /inbound\.audio=\{pkts=40,bytes=8000,lost=0,frames=0,dropped=0,key=0,size=0x0,fps=0,decoder=\?\}/);
  assert.match(text, /dc\{welink:open,in=3\/300B,out=7\/700B\}/);
  assert.match(text, /candidates\{local=host\/udpx1,remote=srflx\/tcpx1\}/);
  assert.ok(!text.includes("192.0.2.10"));
  assert.ok(!text.includes("198.51.100.20"));

  const empty = formatStatsSummary([]);
  assert.equal(
    empty,
    "stats=0 pairs=0[none] inbound.video=none inbound.audio=none candidates{local=0,remote=0}",
  );
  assert.equal(formatStatsSummary(null), empty);
  assert.equal(summarizeStats(undefined).total, 0);
});
