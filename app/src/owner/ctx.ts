import { createContext, useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

export type Desk = { salon: any; role: string; perms: string[]; staffId: string | null; connected: { whatsapp: boolean; razorpay: boolean }; path: string; can: (p: string) => boolean; on: (f: string) => boolean };
export const DeskCtx = createContext<Desk>(null!);
export const useDesk = () => useContext(DeskCtx);
/** Query under the current salon. */
export const useSalon = <T = any>(path: string, opts: { enabled?: boolean; refetchInterval?: number } = {}) => {
  const d = useDesk();
  return useQuery<T>({ queryKey: ['o', d.salon.id, path], queryFn: () => api(`${d.path}${path}`), ...opts });
};
