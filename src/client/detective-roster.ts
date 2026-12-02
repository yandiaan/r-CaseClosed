import type { DetectiveId } from '../shared/types/detective';

export const detectives: Record<DetectiveId, { name: string; portrait: string }> = {
  arga: { name: 'Arga', portrait: new URL('../../unity/Design/identity/caseclosed-detective-pixel-coarse.png', import.meta.url).href },
  nara: { name: 'Nara', portrait: new URL('../../unity/Design/identity/roster/nara.png', import.meta.url).href },
  elias: { name: 'Elias', portrait: new URL('../../unity/Design/identity/roster/elias.png', import.meta.url).href },
  amara: { name: 'Amara', portrait: new URL('../../unity/Design/identity/roster/amara.png', import.meta.url).href },
};
