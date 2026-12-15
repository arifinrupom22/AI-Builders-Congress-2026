/**
 * Manual check for the figure vision stage.
 *
 * Run: node scripts/verify-vision.mjs
 *
 * It draws one small diagram, sends it through the same client the upload path
 * uses, and prints the structured description. It makes one real provider call;
 * it is not part of the automated test suite. With no Gemini key it exits 0 and
 * says the stage is disabled, because that is a valid configuration.
 */
import { createCanvas } from '@napi-rs/canvas';
import config from '../server/src/config.js';
import { createVision } from '../server/src/documents/vision.js';

const vision = createVision({ config, logger: console });
if (!vision.enabled) {
  console.log('vision disabled: no configured Gemini key (set VISION=on and a Gemini fallback/key)');
  process.exitCode = 0;
} else {

  const canvas = createCanvas(640, 360);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 640, 360);
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(240, 180, 110, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(240, 180, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#111111';
  ctx.font = '24px sans-serif';
  ctx.fillText('Cell', 205, 75);
  ctx.fillText('Nucleus', 190, 190);
  ctx.fillText('Cytoplasm', 350, 300);
  ctx.beginPath();
  ctx.moveTo(380, 280);
  ctx.lineTo(320, 230);
  ctx.stroke();

  const buffer = canvas.toBuffer('image/png');
  const result = await vision.describeFigure({
    buffer,
    mimeType: 'image/png',
    pageNumber: 1,
    figureNumber: 1,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
