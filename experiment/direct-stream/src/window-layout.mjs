// Pure window sizing helper for the dedicated game window.
// A selected in-game resolution (e.g. 1920x1080 physical pixels) should make
// the game video area match that many physical pixels on the current display
// (converted to Electron DIP by scaleFactor), while staying centered inside
// the display work area and preserving the aspect ratio when the screen is too
// small. The fixed bottom stage toolbar (停止并关闭 / 全屏 / 运行日志) is added
// outside that video area and is never scaled as part of the game resolution.

export const GAME_STAGE_TOOLBAR_HEIGHT = 48;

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
  const requestedToolbarHeight = Math.max(0, Math.round(Number(input.toolbarHeight) || 0));

  const desiredContentWidth = targetWidth / scaleFactor;
  const desiredContentHeight = targetHeight / scaleFactor;
  const availableContentWidth = Math.max(1, workWidth - frameWidth);
  const availableContentHeight = Math.max(1, workHeight - frameHeight);
  const toolbarHeight = Math.min(
    requestedToolbarHeight,
    Math.max(0, availableContentHeight - 1),
  );
  const availableVideoHeight = Math.max(1, availableContentHeight - toolbarHeight);
  const fitScale = Math.min(
    1,
    availableContentWidth / desiredContentWidth,
    availableVideoHeight / desiredContentHeight,
  );
  const videoWidth = Math.max(
    1,
    Math.min(availableContentWidth, Math.floor(desiredContentWidth * fitScale)),
  );
  const videoHeight = Math.max(
    1,
    Math.min(availableVideoHeight, Math.floor(desiredContentHeight * fitScale)),
  );
  const contentWidth = videoWidth;
  const contentHeight = Math.min(availableContentHeight, videoHeight + toolbarHeight);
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
    videoWidth,
    videoHeight,
    toolbarHeight,
    targetWidth,
    targetHeight,
    scaleFactor,
    desiredContentWidth: Math.round(desiredContentWidth),
    desiredContentHeight: Math.round(desiredContentHeight),
    clamped: fitScale < 0.999999,
    fitScale,
  };
}
