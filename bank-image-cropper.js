(function () {
  "use strict";

  const MIN_IMAGE_WIDTH = 200;
  const EDGE_STEP = 3;
  function reserveSpace(image) {
    if (!image?.matches?.('img[src]')) return;
    const src = image.getAttribute('src').replace(/^(\.\.\/)+/, '');
    const size = window.OGE_IMAGE_SIZES?.[src];
    if (size) { image.width = size[0]; image.height = size[1]; }
  }
  const reserveTree = node => {
    reserveSpace(node);
    node.querySelectorAll?.('img[src]').forEach(reserveSpace);
  };
  new MutationObserver(records => records.forEach(record => {
    if (record.type === 'attributes') reserveSpace(record.target);
    else record.addedNodes.forEach(reserveTree);
  })).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  reserveTree(document);

  function isPaperBlue(red, green, blue) {
    return blue - red > 6 && blue - green > 2 && red >= 170 && green >= 195 && blue >= 205;
  }

  function cropBounds(image) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width < MIN_IMAGE_WIDTH || height < 40) return null;

    const probe = document.createElement("canvas");
    probe.width = width;
    probe.height = height;
    const context = probe.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    const rowBlueRatio = (y) => {
      let blue = 0;
      let sampled = 0;
      for (let x = 0; x < width; x += EDGE_STEP) {
        const offset = (y * width + x) * 4;
        if (isPaperBlue(pixels[offset], pixels[offset + 1], pixels[offset + 2])) blue += 1;
        sampled += 1;
      }
      return sampled ? blue / sampled : 0;
    };
    const colPaperRatio = (x, top, bottom) => {
      let paper = 0;
      let sampled = 0;
      for (let y = top; y < bottom; y += EDGE_STEP) {
        const offset = (y * width + x) * 4;
        if (!isPaperBlue(pixels[offset], pixels[offset + 1], pixels[offset + 2])) paper += 1;
        sampled += 1;
      }
      return sampled ? paper / sampled : 0;
    };

    let top = 0;
    const headerSearchLimit = Math.min(height - 24, 18);
    for (let y = 0; y < headerSearchLimit - 6; y += 1) {
      if (rowBlueRatio(y) < 0.55) continue;
      let consecutive = 0;
      for (let probeY = y; probeY < Math.min(headerSearchLimit, y + 8); probeY += 1) {
        if (rowBlueRatio(probeY) >= 0.5) consecutive += 1;
      }
      if (consecutive < 6) continue;
      let end = y + 8;
      while (end < Math.min(height - 24, headerSearchLimit) && rowBlueRatio(end) >= 0.45) end += 1;
      if (end - y >= 8) {
        top = end;
        break;
      }
    }

    let bottom = height;
    const firstSearchRow = Math.min(height - 6, Math.max(top + 24, Math.floor(height * 0.15)));
    for (let y = firstSearchRow; y < height - 6; y += 1) {
      if (rowBlueRatio(y) < 0.92) continue;
      let consecutive = 0;
      for (let probeY = y; probeY < Math.min(height, y + 8); probeY += 1) {
        if (rowBlueRatio(probeY) >= 0.92) consecutive += 1;
      }
      if (consecutive >= 6) {
        bottom = y;
        break;
      }
    }

    let left = 0;
    let right = width;
    const contentTop = top;
    const contentBottom = Math.max(bottom, 1);
    for (let x = 0; x < Math.floor(width * 0.2); x += 1) {
      if (colPaperRatio(x, contentTop, contentBottom) > 0.25) {
        left = Math.max(0, x - 1);
        break;
      }
    }
    for (let x = width - 1; x > Math.floor(width * 0.8); x -= 1) {
      if (colPaperRatio(x, contentTop, contentBottom) > 0.25) {
        right = Math.min(width, x + 2);
        break;
      }
    }

    const cropWidth = right - left;
    const cropHeight = bottom - top;
    if (cropWidth < width * 0.45 || cropHeight < 36 || cropHeight > height - 4) return null;
    return { left, top, width: cropWidth, height: cropHeight };
  }

  function cropImage(image) {
    if (!image || image.dataset.bankCropApplied || !image.complete || !image.naturalWidth) return;
    image.dataset.bankCropApplied = "true";
    try {
      const bounds = cropBounds(image);
      if (!bounds) return;
      const canvas = document.createElement("canvas");
      canvas.width = bounds.width;
      canvas.height = bounds.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, bounds.left, bounds.top, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
      image.dataset.bankOriginalSrc = image.currentSrc || image.src;
      image.src = canvas.toDataURL("image/png");
      image.width = bounds.width;
      image.height = bounds.height;
      image.classList.add("is-bank-cropped");
    } catch (_) {
      // The original scan stays visible if the browser cannot read it into a canvas.
    }
  }

  function trim(scope) {
    const root = scope || document;
    root.querySelectorAll("img[data-bank-task-crop]").forEach((image) => {
      if (image.complete) cropImage(image);
      else image.addEventListener("load", () => cropImage(image), { once: true });
    });
  }

  window.TochkaBankImages = Object.freeze({ trim });
})();
