import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiBlob } from './api';

/** A picture behind the login, as an address an <img> can show. Every picture keeps its path for good. */
export function useBlobUrl(path: string | null): string | undefined {
  const { data: blob } = useQuery({
    queryKey: ['picture', path],
    queryFn: () => apiBlob(path!),
    enabled: !!path,
    staleTime: Infinity,
    retry: false,
  });
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!blob) return setSrc(undefined);
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return src;
}
