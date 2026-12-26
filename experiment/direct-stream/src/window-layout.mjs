// Pure window sizing helper for the dedicated game window.
// A selected in-game resolution (e.g. 1920x1080 physical pixels) should make
// the game window's content area match that many physical pixels on the
// current display (converted to Electron DIP by scaleFactor), while staying
// centered inside the display work area and preserving the aspect ratio when
// the screen is too small.

export function computeGameWindowLayout(input = {}) {
  const targetWidth = Math.max(1, Math.round(Number(input.width) || 1920));
  const targetHeight = Math.max(1, Math.round(Number(input.height) || 1080));
  const scaleFactor = Math.max(0.25, Number(input.scaleFactor) || 1);
  const work = input.workArea && typeof input.workArea === "object" ? input.workArea : {};
  const workX = Math.round(Number(work.x) || 0);
  const workY = Math.round(Number(work.y) || 0);
  const workWidth = Math.max(1, Math.round(Number(work.width) || targetWidth));
  const workHeight = Math.max(1, Math.round(Number(work.height) || targetHeight));
  const frameWidth = Math.max(0, Math.round(Number(input.frameWidth) || 0));
  const frameHeight = Math.max(0, Math.round(Number(input.frameHeight) || 0));

  const desiredContentWidth = targetWidth / scaleFactor;
  const desiredContentHeight = targetHeight / scaleFactor;
  const availableContentWidth = Math.max(1, workWidth - frameWidth);
  const availableContentHeight = Math.max(1, workHeight - frameHeight);
  const fitScale = Math.min(
    1,
    availableContentWidth / desiredContentWidth,
    availableContentHeight / desiredContentHeight,
  );
  const contentWidth = Math.max(
    1,
    Math.min(availableContentWidth, Math.floor(desiredContentWidth * fitScale)),
  );
  const contentHeight = Math.max(
    1,
    Math.min(availableContentHeight, Math.floor(desiredContentHeight * fitScale)),
  );
  const outerWidth = Math.min(workWidth, contentWidth + frameWidth);
  const outerHeight = Math.min(workHeight, contentHeight + frameHeight);
  const x = Math.round(workX + (workWidth - outerWidth) / 2);
  const y = Math.round(workY + (workHeight - outerHeight) / 2);

  return {
    x,
    y,
    width: outerWidth,
    height: outerHeight,
    contentWidth,
    contentHeight,
    targetWidth,
    targetHeight,
    scaleFactor,
    desiredContentWidth: Math.round(desiredContentWidth),
    desiredContentHeight: Math.round(desiredContentHeight),
    clamped: fitScale < 0.999999,
    fitScale,
  };
}
