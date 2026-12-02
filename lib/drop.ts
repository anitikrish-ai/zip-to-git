// Reads a drag-and-drop, including whole folders (zip files and folders can be dropped).
// Must be called synchronously from the drop handler: the browser clears dataTransfer after it returns.
export function filesFromDrop(dt: DataTransfer, cap: number): Promise<{ files: File[]; folder: boolean }> {
  const plain = Array.from(dt.files);
  const entries = Array.from(dt.items || []).map((i) => (i.kind === 'file' ? (i as any).webkitGetAsEntry?.() : null)).filter(Boolean) as any[];
  if (!entries.some((e) => e.isDirectory)) return Promise.resolve({ files: plain, folder: false });
  return (async () => {
    const out: File[] = [];
    const walk = async (e: any, base: string): Promise<void> => {
      if (out.length > cap) return;
      if (e.isFile) {
        const f: File = await new Promise((res, rej) => e.file(res, rej));
        Object.defineProperty(f, 'webkitRelativePath', { value: base + e.name });
        out.push(f);
      } else if (e.isDirectory) {
        if (e.name.toLowerCase() === '.git') return;
        const r = e.createReader();
        for (;;) {
          const batch: any[] = await new Promise((res, rej) => r.readEntries(res, rej));
          if (!batch.length) break;
          await Promise.all(batch.map((c) => walk(c, base + e.name + '/')));
          if (out.length > cap) break;
        }
      }
    };
    await Promise.all(entries.map((e) => walk(e, '')));
    return { files: out, folder: true };
  })();
}
