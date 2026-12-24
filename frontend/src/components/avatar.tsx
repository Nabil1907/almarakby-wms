import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { S } from '../i18n';
import { api, apiBlob } from '../lib/api';
import { authStore } from '../lib/auth-store';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { uploadFile } from '../lib/stock';

export interface PersonRef {
  id: string;
  fullNameAr: string;
  fullNameEn: string;
  photoId?: string | null;
}

/** A person's picture, or the first letter of their name. It only repeats the name beside it, so it is not read out. */
export function Avatar({ person, size = 42 }: { person: PersonRef | null; size?: number }) {
  const name = useName();
  const photoId = person?.photoId;
  const { data: blob } = useQuery({
    queryKey: ['user-photo', photoId],
    queryFn: () => apiBlob(`/user-photos/${photoId}`),
    enabled: !!photoId,
    // A new picture has a new id.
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
  return (
    <span
      className="ds-ava"
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {photoId && src ? <img src={src} alt="" /> : name(person)?.[0]}
    </span>
  );
}

/** Add, change or remove a picture: your own, or anybody's for whoever manages users. */
export function PhotoEditor({ person, mine }: { person: PersonRef; mine?: boolean }) {
  const qc = useQueryClient();
  const path = mine ? '/me/photo' : `/users/${person.id}/photo`;
  const onSuccess = async () => {
    notifyOk(S.profile.photoSaved);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['users'] }),
      qc.invalidateQueries({ queryKey: ['audit'] }),
      // The one in the menu is mine, also when I changed it from the users page.
      mine || authStore.get().user?.id === person.id ? authStore.loadUser() : undefined,
    ]);
  };
  const add = useMutation({ mutationFn: (file: File) => uploadFile(path, file), onSuccess });
  const remove = useMutation({ mutationFn: () => api(path, { method: 'DELETE' }), onSuccess });
  const busy = add.isPending || remove.isPending;
  return (
    <div className="ds-row wrap">
      <Avatar person={person} size={96} />
      <div>
        <div className="ds-row wrap">
          <label className="ds-btn sm">
            {person.photoId ? S.profile.changePhoto : S.profile.addPhoto}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="ds-visually-hidden"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) add.mutate(file);
                e.target.value = '';
              }}
            />
          </label>
          {person.photoId && (
            <button
              type="button"
              className="ds-btn ghost sm"
              disabled={busy}
              onClick={() => remove.mutate()}
            >
              {S.profile.removePhoto}
            </button>
          )}
        </div>
        <p className="ds-muted ds-small">{S.profile.photoHint}</p>
      </div>
    </div>
  );
}
