/** One submission per card at a time. The final response supersedes queued previews. */
export function manualStream(render: (text: string) => void) {
  let raw: string | undefined;
  let frame: number | undefined;
  return {
    get pending() { return raw !== undefined; },
    begin(source: string) {
      if (raw !== undefined || !source.trim()) return false;
      raw = "";
      return true;
    },
    append(delta: string) {
      if (raw === undefined) return;
      raw += delta;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (raw !== undefined) render(raw);
      });
    },
    finish() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = raw = undefined;
    },
  };
}
