import { api } from "./api.js";

export function liveLocation({ getTarget, onState, onPoint, onError }) {
  const geo = navigator.geolocation;
  const options = { enableHighAccuracy: true, timeout: 9000, maximumAge: 5000 };
  let watchId, timer, fix, version = 0, pending, refreshing, state;

  function setState(next) {
    if (state === next) return;
    state = next;
    onState(next);
  }

  function stop(withdraw = true) {
    const wasSharing = watchId !== undefined;
    version++;
    if (wasSharing) geo.clearWatch(watchId);
    watchId = undefined;
    clearInterval(timer);
    fix = null;
    refreshing = false;
    onPoint?.(null);
    setState("off");
    const target = getTarget();
    if (withdraw && target && wasSharing) {
      const clear = Promise.resolve(pending)
        .then(() => api.shareLocation(target.path, target.token, null))
        .catch(() => {});
      pending = clear;
      void clear.then(() => { if (pending === clear) pending = null; });
    }
  }

  async function publish(current) {
    const target = getTarget();
    if (document.hidden || !target || !fix || pending || current !== version) return;
    pending = api.shareLocation(target.path, target.token, fix.point, { captured_at: fix.at, accuracy: fix.accuracy }).then(
      () => {
        if (current === version) setState("live");
      },
      (error) => {
        if (current === version) { setState("paused"); if (error.status === 409) onError(error.detail || error.message); }
      },
    );
    const write = pending;
    await write;
    if (pending === write) pending = null;
  }

  function start() {
    if (watchId !== undefined) return;
    if (!geo) return onError("Location is unavailable. You can mark the scene on the map.");
    const current = ++version;
    setState("waiting");
    const received = (pos) => {
      if (current !== version || document.hidden || Date.now() - pos.timestamp > 15000 || (fix && pos.timestamp < fix.at)) return;
      const point = [pos.coords.longitude, pos.coords.latitude];
      const first = !fix;
      fix = { point, at: pos.timestamp, accuracy: pos.coords.accuracy };
      onPoint?.(point);
      if (!getTarget()) setState("ready");
      else if (first) void publish(current);
    };
    const failed = (failure) => {
      if (current !== version) return;
      if (failure.code === 1) stop();
      else setState("paused");
      onError(
        failure.code === 3
          ? "Location request timed out. Try again or use the map."
          : "Location permission unavailable. You can still send a report.",
      );
    };
    watchId = geo.watchPosition(received, failed, options);
    timer = setInterval(() => {
      if (fix && Date.now() - fix.at < 15000) {
        void publish(current);
      } else if (!refreshing) {
        refreshing = true;
        geo.getCurrentPosition(
          (pos) => {
            if (current !== version) return;
            refreshing = false;
            received(pos);
            void publish(current);
          },
          (failure) => {
            if (current !== version) return;
            refreshing = false;
            failed(failure);
          },
          options,
        );
      }
    }, 6000);
  }
  return { start, stop, get enabled() { return watchId !== undefined; } };
}
