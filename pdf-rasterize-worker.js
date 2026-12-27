"use strict";

import * as mupdf from "./node_modules/mupdf/dist/mupdf.js";

self.onmessage = ({ data: { arrayBuffer, filename, width } }) => {
  console.log("pdf-rasterize-worker on ", filename);
  self.postMessage(rasterizePDF(arrayBuffer, filename, width));
};

self.postMessage("ready"); // race, because loading the mupdf wasm takes a while and onmessage is only installed afterwards.

/**
 * @typedef {object} RasterizedPage
 * @property {string} name - File name, e.g. "my_file-page-01.png".
 * @property {string} url - PNG data URL, e.g. "data:image/png;base64,...".
 *
 * @typedef {object} RasterizedPdf
 * @property {RasterizedPage[]} pages
 */
/**
 * @param {ArrayBuffer} fileBuffer
 * @param {string} fileName
 * @param {number} pngWidth
 * @returns {RasterizedPdf}
 */
function rasterizePDF(fileBuffer, fileName, pngWidth) {
  const pdf = mupdf.Document.openDocument(fileBuffer, "application/pdf");
  try {
    const fname = fileName.replace(/\s/g, "_");
    /** @type{RasterizedPage[]} */
    const pages = [];
    const pageCount = pdf.countPages();
    const padding = String(pageCount).length;

    for (let index = 0; index < pageCount; index++) {
      const page = pdf.loadPage(index);
      try {
        const bounds = page.getBounds();
        const pageWidth = bounds[2] - bounds[0];
        const zoom = Number(pngWidth) / pageWidth;

        const pix = page.toPixmap([zoom, 0, 0, zoom, 0, 0], mupdf.ColorSpace.DeviceRGB);
        const bytes = new Uint8Array(pix.asPNG());
        pages.push({
          name: `${fname}-page-${String(index + 1).padStart(padding, "0")}.png`,
          url: `data:image/png;base64,${bytes.toBase64()}`
        });
        pix.destroy();
      } finally {
        page.destroy();
      }
    }
    return { pages };
  } finally {
    pdf.destroy();
  }
}