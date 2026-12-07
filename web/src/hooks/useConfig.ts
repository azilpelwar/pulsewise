import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

/** GET /api/config: app name and registration mode (open | invite | closed). */
export function useConfig() {
  return useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 5 * 60_000 });
}
