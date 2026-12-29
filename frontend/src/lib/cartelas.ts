import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs, type ItemRow } from './master-data';
import { uploadFile } from './stock';

/** A supplier's swatch card: the code written on it, its picture, and the item it stands for. */
export interface Cartela {
  id: string;
  code: string;
  itemId: string;
  /** Nobody has said yet which fabric it is. */
  isWaiting: boolean;
  photoId: string | null;
  createdAt: string;
  createdBy: { id: string; fullNameAr: string; fullNameEn: string };
  item: ItemRow;
}
export interface CartelaMatches {
  /** The card with this very code. */
  same: Cartela | null;
  /** Cards whose picture looks like this one, the closest first. */
  similar: Cartela[];
}
interface CartelaInput {
  code: string;
  customerId?: string | null;
}

const fields = ({ code, customerId }: CartelaInput) => ({ code, customerId: customerId ?? '' });

export const findCartela = (dto: CartelaInput, photo: File | null) =>
  uploadFile<CartelaMatches>('/cartelas/matches', photo, fields(dto));
export const createCartela = (dto: CartelaInput, photo: File | null) =>
  uploadFile<Cartela>('/cartelas', photo, fields(dto));
export const completeCartela = (id: string, dto: object) =>
  api<Cartela>(`/cartelas/${id}/complete`, { method: 'POST', json: dto });
export const linkCartela = (id: string, itemId: string) =>
  api<Cartela & { papers: { docNo: string | null; status: string }[] }>(`/cartelas/${id}/link`, {
    method: 'POST',
    json: { itemId },
  });

export const useCartelas = (state: 'waiting' | 'done') =>
  useQuery({
    queryKey: ['cartelas', state],
    queryFn: () => api<Cartela[]>(`/cartelas${qs({ state })}`),
  });
