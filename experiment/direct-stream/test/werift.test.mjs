import { test } from "node:test";
import assert from "node:assert/strict";
import { RTCPeerConnection } from "werift";
import {
  createWelinkOffer,
  createWelinkPeer,
  createWeriftPeerConfiguration,
} from "../src/welink-client.mjs";

test("createWeriftPeerConfiguration declares H264/opus and host-only ICE", () => {
  const config = createWeriftPeerConfiguration();
  assert.deepEqual(config.iceServers, []);
  assert.equal(config.iceUseDefaultStunServer, false);
  assert.equal(config.iceUseIpv4, true);
  assert.equal(config.iceUseIpv6, false);
  assert.equal(config.iceUseTcp, false);
  assert.equal(config.bundlePolicy, "max-bundle");
  assert.equal(config.iceGatheringCompletion, "blocking");
  assert.equal(config.dataChannelBinaryType, "nodebuffer");
  assert.deepEqual(config.headerExtensions, { audio: [], video: [] });

  assert.equal(config.codecs.video.length, 1);
  assert.equal(config.codecs.video[0].payloadType, 102);
  assert.equal(config.codecs.video[0].mimeType.toLowerCase(), "video/h264");
  assert.equal(config.codecs.video[0].clockRate, 90000);
  assert.match(config.codecs.video[0].parameters ?? "", /profile-level-id=42e01f/);
  assert.match(config.codecs.video[0].parameters ?? "", /packetization-mode=1/);

  assert.equal(config.codecs.audio.length, 1);
  assert.equal(config.codecs.audio[0].payloadType, 111);
  assert.equal(config.codecs.audio[0].mimeType.toLowerCase(), "audio/opus");
  assert.equal(config.codecs.audio[0].clockRate, 48000);
  assert.equal(config.codecs.audio[0].channels, 2);
  assert.equal(config.codecs.audio[0].parameters, "minptime=10;useinbandfec=1");
});

test("createWelinkPeer returns a werift peer connection", async () => {
  const config = createWeriftPeerConfiguration();
  const pc = createWelinkPeer();
  assert.ok(pc instanceof RTCPeerConnection);
  assert.equal(pc.config.bundlePolicy, config.bundlePolicy);
  assert.equal(pc.config.iceGatheringCompletion, config.iceGatheringCompletion);
  assert.equal(typeof pc.createOffer, "function");
  assert.equal(typeof pc.setLocalDescription, "function");
  assert.equal(typeof pc.createDataChannel, "function");
  assert.equal(typeof pc.addTransceiver, "function");
  await pc.close();
});

test(
  "createWelinkOffer builds a bundled H264/opus offer with host candidates and stereo munge",
  { timeout: 60000 },
  async () => {
    const pc = createWelinkPeer();
    try {
      const dc = pc.createDataChannel("welink");
      assert.equal(dc.label, "welink");
      assert.ok(["connecting", "open"].includes(dc.readyState));
      pc.addTransceiver("video", { direction: "sendrecv" });
      pc.addTransceiver("audio", { direction: "sendrecv" });

      const result = await createWelinkOffer(pc);
      assert.equal(result.munged, true);
      assert.ok(result.candidates.length > 0, "expected gathered host candidates");
      const sdp = result.sdp;
      assert.match(sdp, /^v=0\r?\n/);
      assert.match(sdp, /^a=group:BUNDLE /m);
      assert.match(sdp, /^m=video \d+ UDP\/TLS\/RTP\/SAVPF /m);
      assert.match(sdp, /^m=audio \d+ UDP\/TLS\/RTP\/SAVPF /m);
      assert.match(sdp, /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel/m);
      assert.match(sdp, /^a=rtpmap:102 H264\/90000\r?$/m);
      assert.match(sdp, /^a=fmtp:102 .*profile-level-id=42e01f/m);
      assert.match(sdp, /^a=rtpmap:111 opus\/48000\/2\r?$/mi);
      assert.match(sdp, /^a=fmtp:111 minptime=10;useinbandfec=1;stereo=1\r?$/m);
      assert.match(sdp, /^a=ice-ufrag:/m);
      assert.match(sdp, /^a=fingerprint:sha-256 /m);
      assert.match(sdp, /^a=candidate:\S+ 1 udp \d+ \S+ \d+ typ host/m);
      assert.doesNotMatch(sdp, /^a=rtpmap:\d+ (rtx|red|ulpfec|flexfec|telephone-event|CN)\//im);

      assert.equal(pc.localDescription.type, "offer");
      assert.equal(pc.localDescription.sdp, sdp);
      assert.equal(result.offer.type, "offer");
      assert.ok(result.originalSdp.includes("a=fmtp:111 minptime=10;useinbandfec=1"));
      assert.ok(!result.originalSdp.includes(";stereo=1"));
      assert.ok(result.sdp.includes(";stereo=1"));
    } finally {
      await pc.close();
    }
  },
);
