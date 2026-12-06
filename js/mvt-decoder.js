/* MotoNav MVT Protobuf & Gzip Decoder — shared between Web Worker and Main Thread fallback */
(function (globalScope) {
  "use strict";

  const MVT_TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
  const MVT_WANTED_LAYERS = new Set(["water", "waterway", "transportation", "transportation_name", "place"]);
  const MVT_WANTED_KEYS = new Set(["class", "subclass", "name", "name:et", "name:latin", "ref", "rank", "ramp", "brunnel", "intermittent"]);

  function mvtDecodeUtf8(bytes, start, end) {
    const s0 = Math.max(0, Math.min(bytes.length, start));
    const e0 = Math.max(s0, Math.min(bytes.length, end));
    if (MVT_TEXT_DECODER) return MVT_TEXT_DECODER.decode(bytes.subarray(s0, e0));
    let s = "";
    for (let i = s0; i < e0; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function mvtReadVarint(buf, posObj, limit) {
    const end = limit !== undefined ? Math.min(limit, buf.length) : buf.length;
    let val = 0, mult = 1, count = 0;
    while (posObj.p < end && count < 10) {
      const b = buf[posObj.p++];
      val += (b & 0x7f) * mult;
      if ((b & 0x80) === 0) return val;
      mult *= 128;
      count++;
    }
    return val;
  }

  function mvtReadVarint32(buf, posObj, limit) {
    const end = limit !== undefined ? Math.min(limit, buf.length) : buf.length;
    let shift = 0, val = 0, count = 0;
    while (posObj.p < end && count < 10) {
      const b = buf[posObj.p++];
      if (shift < 32) val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return val >>> 0;
      shift += 7;
      count++;
    }
    return val >>> 0;
  }

  function mvtReadSignedVarint(buf, posObj, limit) {
    const end = limit !== undefined ? Math.min(limit, buf.length) : buf.length;
    let lo = 0, hi = 0, shift = 0;
    for (let count = 0; count < 10 && posObj.p < end; count++) {
      const b = buf[posObj.p++];
      const low7 = b & 0x7f;
      if (shift < 28) {
        lo |= low7 << shift;
      } else if (shift === 28) {
        lo |= (low7 & 0x0f) << 28;
        hi |= (low7 >>> 4);
      } else {
        hi |= low7 << (shift - 32);
      }
      if ((b & 0x80) === 0) {
        return hi * 4294967296 + (lo >>> 0);
      }
      shift += 7;
    }
    return hi * 4294967296 + (lo >>> 0);
  }

  function mvtSkipField(buf, posObj, wireType, limit) {
    const end = limit !== undefined ? Math.min(limit, buf.length) : buf.length;
    if (wireType === 0) {
      mvtReadVarint(buf, posObj, end);
      return true;
    }
    if (wireType === 1) {
      posObj.p = Math.min(end, posObj.p + 8);
      return true;
    }
    if (wireType === 2) {
      const len = mvtReadVarint(buf, posObj, end);
      if (len < 0 || posObj.p + len > end) { posObj.p = end; return false; }
      posObj.p += len;
      return true;
    }
    if (wireType === 5) {
      posObj.p = Math.min(end, posObj.p + 4);
      return true;
    }
    posObj.p = end;
    return false;
  }

  function mvtReadValue(buf, start, end, dvRef) {
    const safeEnd = Math.min(end, buf.length);
    const pos = { p: start };
    let res = null;
    while (pos.p < safeEnd) {
      const prevP = pos.p;
      const tag = mvtReadVarint32(buf, pos, safeEnd);
      if (pos.p === prevP) break;
      const field = tag >>> 3;
      const wt = tag & 7;
      if (field === 1 && wt === 2) {
        const len = mvtReadVarint(buf, pos, safeEnd);
        const strEnd = Math.min(safeEnd, pos.p + len);
        res = mvtDecodeUtf8(buf, pos.p, strEnd);
        pos.p = strEnd;
      } else if (field === 2 && wt === 5) {
        if (pos.p + 4 > safeEnd) break;
        if (!dvRef.dv) dvRef.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        res = dvRef.dv.getFloat32(pos.p, true);
        pos.p += 4;
      } else if (field === 3 && wt === 1) {
        if (pos.p + 8 > safeEnd) break;
        if (!dvRef.dv) dvRef.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        res = dvRef.dv.getFloat64(pos.p, true);
        pos.p += 8;
      } else if (field === 4 && wt === 0) {
        res = mvtReadSignedVarint(buf, pos, safeEnd);
      } else if (field === 5 && wt === 0) {
        res = mvtReadVarint(buf, pos, safeEnd);
      } else if (field === 6 && wt === 0) {
        const n = mvtReadVarint(buf, pos, safeEnd);
        res = (n % 2 === 1) ? -((n + 1) / 2) : (n / 2);
      } else if (field === 7 && wt === 0) {
        res = mvtReadVarint(buf, pos, safeEnd) !== 0;
      } else {
        if (!mvtSkipField(buf, pos, wt, safeEnd)) break;
      }
    }
    return res;
  }

  function mvtDecodeGeometry(buf, start, end, coordScale) {
    const safeEnd = Math.min(end, buf.length);
    const pos = { p: start };
    const rings = [];
    let cur = null;
    let cx = 0, cy = 0;
    const sc = coordScale || 1;

    while (pos.p < safeEnd) {
      const prevP = pos.p;
      const cmdInt = mvtReadVarint32(buf, pos, safeEnd);
      if (pos.p === prevP) break;
      const cmd = cmdInt & 0x7;
      const count = cmdInt >>> 3;
      if (cmd === 1) {
        for (let i = 0; i < count && pos.p < safeEnd; i++) {
          const dx = mvtReadVarint32(buf, pos, safeEnd);
          if (pos.p >= safeEnd) break;
          const dy = mvtReadVarint32(buf, pos, safeEnd);
          cx += (dx >>> 1) ^ -(dx & 1);
          cy += (dy >>> 1) ^ -(dy & 1);
          cur = sc === 1 ? [cx, cy] : [cx * sc, cy * sc];
          rings.push(cur);
        }
      } else if (cmd === 2) {
        if (!cur) { cur = sc === 1 ? [cx, cy] : [cx * sc, cy * sc]; rings.push(cur); }
        for (let i = 0; i < count && pos.p < safeEnd; i++) {
          const dx = mvtReadVarint32(buf, pos, safeEnd);
          if (pos.p >= safeEnd) break;
          const dy = mvtReadVarint32(buf, pos, safeEnd);
          cx += (dx >>> 1) ^ -(dx & 1);
          cy += (dy >>> 1) ^ -(dy & 1);
          cur.push(sc === 1 ? cx : cx * sc, sc === 1 ? cy : cy * sc);
        }
      } else if (cmd === 7) {
        // ClosePath handled during Canvas draw
      } else {
        break;
      }
    }
    return rings;
  }

  function mvtRoadTier(cls) {
    if (!cls) return -1;
    if (cls === "motorway" || cls === "trunk" || cls === "primary" ||
        cls === "motorway_link" || cls === "trunk_link" || cls === "primary_link") return 4;
    if (cls === "secondary" || cls === "tertiary" ||
        cls === "secondary_link" || cls === "tertiary_link") return 3;
    if (cls === "minor" || cls === "unclassified" || cls === "residential" ||
        cls === "living_street" || cls === "busway") return 2;
    if (cls === "service") return 1;
    if (cls === "track" || cls === "path") return 0;
    return -1;
  }

  function parseMvtTile(arrayBuffer) {
    const buf = new Uint8Array(arrayBuffer);
    if (buf.length >= 1 && (buf[0] === 0x3c || buf[0] === 0x7b)) {
      throw new Error("Non-MVT response");
    }
    const pos = { p: 0 };
    const dvRef = { dv: null };
    const result = {
      extent: 4096,
      water: [],
      waterwayMajor: [],
      waterwayMinor: [],
      roads: [[], [], [], [], []],
      railways: [],
      surfaceRailways: [],
      roadBrunnels: [],
      streetLabels: [],
      placeLabels: []
    };

    while (pos.p < buf.length) {
      const prevP = pos.p;
      const tag = mvtReadVarint32(buf, pos, buf.length);
      if (pos.p === prevP) break;
      const field = tag >>> 3;
      const wt = tag & 7;
      if (field === 3 && wt === 2) {
        const layerLen = mvtReadVarint(buf, pos, buf.length);
        const layerStart = pos.p;
        const layerEnd = Math.min(buf.length, layerStart + layerLen);
        pos.p = layerEnd;
        if (layerEnd <= layerStart) continue;

        let layerName = "";
        let scanPos = { p: layerStart };
        while (scanPos.p < layerEnd) {
          const prevS = scanPos.p;
          const stag = mvtReadVarint32(buf, scanPos, layerEnd);
          if (scanPos.p === prevS) break;
          const sf = stag >>> 3;
          const swt = stag & 7;
          if (sf === 1 && swt === 2) {
            const nlen = mvtReadVarint(buf, scanPos, layerEnd);
            const nEnd = Math.min(layerEnd, scanPos.p + nlen);
            layerName = mvtDecodeUtf8(buf, scanPos.p, nEnd);
            break;
          }
          if (!mvtSkipField(buf, scanPos, swt, layerEnd)) break;
        }
        if (!MVT_WANTED_LAYERS.has(layerName)) continue;

        const lpos = { p: layerStart };
        let extent = 4096;
        const keys = [];
        const values = [];
        const rawFeatures = [];

        while (lpos.p < layerEnd) {
          const prevL = lpos.p;
          const ltag = mvtReadVarint32(buf, lpos, layerEnd);
          if (lpos.p === prevL) break;
          const lf = ltag >>> 3;
          const lwt = ltag & 7;
          if (lf === 2 && lwt === 2) {
            const flen = mvtReadVarint(buf, lpos, layerEnd);
            const fEnd = Math.min(layerEnd, lpos.p + flen);
            if (fEnd > lpos.p) rawFeatures.push([lpos.p, fEnd]);
            lpos.p = fEnd;
          } else if (lf === 3 && lwt === 2) {
            const klen = mvtReadVarint(buf, lpos, layerEnd);
            const kEnd = Math.min(layerEnd, lpos.p + klen);
            keys.push(mvtDecodeUtf8(buf, lpos.p, kEnd));
            lpos.p = kEnd;
          } else if (lf === 4 && lwt === 2) {
            const vlen = mvtReadVarint(buf, lpos, layerEnd);
            const vEnd = Math.min(layerEnd, lpos.p + vlen);
            values.push(mvtReadValue(buf, lpos.p, vEnd, dvRef));
            lpos.p = vEnd;
          } else if (lf === 5 && lwt === 0) {
            extent = mvtReadVarint(buf, lpos, layerEnd) || 4096;
          } else {
            if (!mvtSkipField(buf, lpos, lwt, layerEnd)) break;
          }
        }

        const coordScale = extent === 4096 ? 1 : (4096 / extent);

        for (let fi = 0; fi < rawFeatures.length; fi++) {
          const fStart = rawFeatures[fi][0], fEnd = Math.min(layerEnd, rawFeatures[fi][1]);
          const fpos = { p: fStart };
          let geomType = 0;
          let tagsStart = 0, tagsEnd = 0;
          let geomStart = 0, geomEnd = 0;

          while (fpos.p < fEnd) {
            const prevF = fpos.p;
            const ftag = mvtReadVarint32(buf, fpos, fEnd);
            if (fpos.p === prevF) break;
            const ff = ftag >>> 3;
            const fwt = ftag & 7;
            if (ff === 2 && fwt === 2) {
              const len = mvtReadVarint(buf, fpos, fEnd);
              tagsStart = fpos.p;
              tagsEnd = Math.min(fEnd, fpos.p + len);
              fpos.p = tagsEnd;
            } else if (ff === 3 && fwt === 0) {
              geomType = mvtReadVarint32(buf, fpos, fEnd);
            } else if (ff === 4 && fwt === 2) {
              const len = mvtReadVarint(buf, fpos, fEnd);
              geomStart = fpos.p;
              geomEnd = Math.min(fEnd, fpos.p + len);
              fpos.p = geomEnd;
            } else {
              if (!mvtSkipField(buf, fpos, fwt, fEnd)) break;
            }
          }

          if (geomEnd <= geomStart) continue;

          const props = {};
          if (tagsEnd > tagsStart) {
            const tpos = { p: tagsStart };
            while (tpos.p < tagsEnd) {
              const prevT = tpos.p;
              const ki = mvtReadVarint32(buf, tpos, tagsEnd);
              if (tpos.p >= tagsEnd || tpos.p === prevT) break;
              const vi = mvtReadVarint32(buf, tpos, tagsEnd);
              const k = keys[ki];
              if (k && MVT_WANTED_KEYS.has(k)) props[k] = values[vi];
            }
          }

          if (layerName === "water" && geomType === 3) {
            const rings = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
            if (rings.length) result.water.push(rings);
          } else if (layerName === "waterway" && geomType === 2) {
            const lines = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
            const cls = props.class || "";
            const target = (cls === "river" || cls === "canal") ? result.waterwayMajor : result.waterwayMinor;
            for (let li = 0; li < lines.length; li++) {
              if (lines[li].length >= 4) target.push(lines[li]);
            }
          } else if (layerName === "transportation" && geomType === 2) {
            const isBrunnel = props.brunnel === "bridge" || props.brunnel === "tunnel";
            if (props.class === "rail") {
              const lines = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
              for (let li = 0; li < lines.length; li++) {
                if (lines[li].length >= 4) {
                  result.railways.push(lines[li]);
                  if (!isBrunnel) result.surfaceRailways.push(lines[li]);
                }
              }
              continue;
            }
            const tier = mvtRoadTier(props.class);
            if (tier < 0) continue;
            const lines = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
            const bucket = result.roads[tier];
            for (let li = 0; li < lines.length; li++) {
              if (lines[li].length >= 4) {
                bucket.push(lines[li]);
                if (isBrunnel && tier >= 1) result.roadBrunnels.push(lines[li]);
              }
            }
          } else if (layerName === "transportation_name" && geomType === 2) {
            const text = props["name:et"] || props.name || props["name:latin"] || props.ref;
            if (!text) continue;
            const tier = mvtRoadTier(props.class);
            if (tier < 2) continue;
            const lines = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
            if (!lines.length) continue;
            const txtStr = String(text);
            let bestPts = null;
            let bestLen = 0;
            for (let li = 0; li < lines.length; li++) {
              const pts = lines[li];
              if (pts.length < 4) continue;
              let lineLen = 0;
              for (let pi = 2; pi < pts.length; pi += 2) {
                lineLen += Math.hypot(pts[pi] - pts[pi - 2], pts[pi + 1] - pts[pi - 1]);
              }
              if (lineLen >= 35) {
                const midIdx = ((pts.length / 2) >> 1) * 2;
                result.streetLabels.push({
                  x: pts[midIdx],
                  y: pts[midIdx + 1],
                  pts,
                  len: lineLen,
                  text: txtStr,
                  tier
                });
              }
              if (lineLen > bestLen) {
                bestLen = lineLen;
                bestPts = pts;
              }
            }
            if (bestPts && bestLen < 35) {
              const midIdx = ((bestPts.length / 2) >> 1) * 2;
              result.streetLabels.push({
                x: bestPts[midIdx],
                y: bestPts[midIdx + 1],
                pts: bestPts,
                len: bestLen,
                text: txtStr,
                tier
              });
            }
          } else if (layerName === "place" && geomType === 1) {
            const text = props["name:et"] || props.name || props["name:latin"];
            if (!text) continue;
            const cls = props.class || "";
            let prio = 0;
            if (cls === "city") prio = 4;
            else if (cls === "town") prio = 3;
            else if (cls === "village" || cls === "suburb") prio = 2;
            else if (cls === "hamlet" || cls === "quarter" || cls === "neighbourhood") prio = 1;
            if (prio === 0) continue;
            const pts = mvtDecodeGeometry(buf, geomStart, geomEnd, coordScale);
            if (!pts.length || pts[0].length < 2) continue;
            result.placeLabels.push({
              x: pts[0][0],
              y: pts[0][1],
              text: String(text),
              prio
            });
          }
        }
      } else {
        if (!mvtSkipField(buf, pos, wt, buf.length)) break;
      }
    }
    return result;
  }

  async function maybeGunzipBuffer(ab) {
    const u8 = new Uint8Array(ab);
    if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
      if (typeof DecompressionStream === "undefined") {
        throw new Error("Gzip tile decompression unavailable");
      }
      const ds = new DecompressionStream("gzip");
      const stream = new Blob([ab]).stream().pipeThrough(ds);
      return await new Response(stream).arrayBuffer();
    }
    return ab;
  }

  async function decodeRawMvtBuffer(ab) {
    if (!ab || ab.byteLength === 0) return parseMvtTile(new ArrayBuffer(0));
    const unzipped = await maybeGunzipBuffer(ab);
    return parseMvtTile(unzipped);
  }

  globalScope.MotoNavMvtDecoder = {
    parseMvtTile,
    maybeGunzipBuffer,
    decodeRawMvtBuffer
  };
})(typeof self !== "undefined" ? self : window);
