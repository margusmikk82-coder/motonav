/* MotoNav MVT Web Worker — decodes gzip + protobuf vector tiles off the main UI thread */
importScripts("/js/mvt-decoder.js");

self.onmessage = async function (ev) {
  const msg = ev && ev.data;
  if (!msg || typeof msg.id !== "number") return;
  try {
    const data = await self.MotoNavMvtDecoder.decodeRawMvtBuffer(msg.buffer);
    self.postMessage({ id: msg.id, data });
  } catch (err) {
    self.postMessage({ id: msg.id, error: (err && err.message) ? err.message : "MVT decode failed" });
  }
};
