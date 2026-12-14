"use client";

import { useEffect, useMemo, useState } from "react";
import { isManagedAssetPath, resolveAssetSrc } from "../utils/assetPath";

const EMPTY_ASSET_MAP: Record<string, string> = {};

/**
 * Resolves every managed asset referenced in `content` (`assets/<id>.<ext>`)
 * to an inline data URL so previews and the WYSIWYG editor can display local
 * images with zero network access.
 */
export function useAssetSrcMap(
  content: string,
  assetsVersion: number
): Record<string, string> {
  const [assetSrcMap, setAssetSrcMap] = useState<Record<string, string>>({});

  const referencedPaths = useMemo(() => {
    const paths = new Set<string>();
    const imgRe = /!\[[^\]]*\]\(([^)\s]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = imgRe.exec(content)) !== null) {
      const path = match[1].trim();
      if (isManagedAssetPath(path)) {
        paths.add(path);
      }
    }
    return Array.from(paths);
  }, [content]);

  useEffect(() => {
    if (referencedPaths.length === 0) return;

    let isMounted = true;
    Promise.all(
      referencedPaths.map(async (path) => ({
        path,
        src: await resolveAssetSrc(path),
      }))
    ).then((results) => {
      if (!isMounted) return;
      const next: Record<string, string> = {};
      for (const { path, src } of results) {
        if (src) next[path] = src;
      }
      setAssetSrcMap(next);
    });

    return () => {
      isMounted = false;
    };
  }, [referencedPaths, assetsVersion]);

  return referencedPaths.length === 0 ? EMPTY_ASSET_MAP : assetSrcMap;
}
