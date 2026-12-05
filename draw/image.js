const width = 990;
const ink = '#40324b';
const cream = '#fff5e9';
const serif = '"Noto Serif SC", "Songti SC", SimSun, Georgia, serif';
const sans = '"Microsoft YaHei", system-ui, sans-serif';

function lines(ctx, text, maxWidth) {
  const result = [];
  let line = '';
  for (const char of text) {
    if (line && ctx.measureText(line + char).width > maxWidth) {
      result.push(line);
      line = '';
    }
    line += char;
  }
  if (line) result.push(line);
  return result;
}

function type(ctx, text, x, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export async function saveImage(event, url, dateFormat, result = false) {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法生成图片');
  const titleFont = `700 68px ${serif}`;
  const prizeFont = `500 40px ${sans}`;
  ctx.font = titleFont;
  const title = lines(ctx, event.title, 772);
  ctx.font = prizeFont;
  const prize = lines(ctx, event.prize, 772);
  const header = 245 + title.length * 84 + prize.length * 56;
  const rows = Math.ceil(event.winners.length / 4);
  const resultHeight = result ? 120 + rows * 58 : 0;
  const footerY = header + 236 + resultHeight;
  canvas.width = width;
  canvas.height = footerY + 136;
  ctx.fillStyle = '#f4e4e5';
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.fillStyle = cream;
  ctx.beginPath(); ctx.roundRect(42, 42, width - 84, canvas.height - 84, 28); ctx.fill();
  ctx.save(); ctx.clip();
  const gradient = ctx.createLinearGradient(54, 44, width - 54, header);
  gradient.addColorStop(0, '#392e49');
  gradient.addColorStop(.58, '#74536e');
  gradient.addColorStop(1, '#b8655e');
  ctx.fillStyle = gradient;
  ctx.fillRect(42, 42, width - 84, header - 42);
  // Warm color planes echo the illustrated site's sunset.
  for (const [color, points] of [
    ['#f2a6942a', [[42, header], [365, header - 46], [651, header - 109], [948, header - 67], [948, header]]],
    ['#c998c127', [[480, 42], [747, 42], [945, 153], [945, 238], [698, 133]]],
  ]) {
    ctx.beginPath(); points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }
  ctx.restore();

  type(ctx, '✦  peco.', 96, 124, '700 40px Georgia, serif', cream);
  type(ctx, result ? '开奖结果' : '免费抽奖', 96, 190, `500 29px ${sans}`, '#ffe0c3');
  title.forEach((line, index) => type(ctx, line, 96, 266 + index * 84, titleFont, cream));
  prize.forEach((line, index) => type(ctx, line, 96, 264 + title.length * 84 + index * 56, prizeFont, '#ffe2cb'));
  for (const x of [42, width - 42]) {
    ctx.beginPath(); ctx.arc(x, header, 17, 0, 2 * Math.PI); ctx.fillStyle = '#f4e4e5'; ctx.fill();
  }
  type(ctx, '奖品数量', 96, header + 70, `500 27px ${sans}`, '#765f72');
  type(ctx, `${event.quantity} 份`, 96, header + 119, `700 38px ${sans}`, ink);
  type(ctx, '开奖时间（北京时间）', 315, header + 70, `500 27px ${sans}`, '#765f72');
  type(ctx, dateFormat.format(event.deadline), 315, header + 119, `700 38px ${sans}`, ink);

  if (result) {
    const detail = event.winners.length ? `${event.count} 人报名 · ${event.winners.length} 个中奖号` : '本次活动无人报名';
    type(ctx, detail, 96, header + 187, `650 31px ${sans}`, ink);
    event.winners.forEach((code, index) => {
      const x = 96 + (index % 4) * 199;
      const y = header + 214 + Math.floor(index / 4) * 58;
      ctx.beginPath(); ctx.roundRect(x, y, 182, 47, 8); ctx.fillStyle = '#f0e0e8'; ctx.fill();
      type(ctx, code, x + 15, y + 33, '700 28px Consolas, monospace', ink);
    });
  } else {
    const progression = event.drawnAt ? '已开奖 · 打开链接查看结果' : '打开链接查看活动';
    type(ctx, progression, 96, header + 186, `650 29px ${sans}`, ink);
  }
  ctx.beginPath(); ctx.moveTo(96, footerY - 12); ctx.lineTo(width - 96, footerY - 12);
  ctx.strokeStyle = '#d6bec8'; ctx.setLineDash([6, 8]); ctx.stroke();
  ctx.font = '26px Consolas, monospace';
  lines(ctx, url, width - 192).slice(0, 2).forEach((line, index) => {
    type(ctx, line, 96, footerY + 39 + index * 35, '26px Consolas, monospace', ink);
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败，请重试')), 'image/png');
  });
}
