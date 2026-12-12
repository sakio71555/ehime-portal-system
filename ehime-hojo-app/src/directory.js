import { getApplicationStatus } from './portalHelpers.js';

export const cityLinks = [
  { label: '松山市', to: '/area/matsuyama' },
  { label: '今治市', to: '/area/imabari' },
  { label: '宇和島市', to: '/area/uwajima' },
  { label: '新居浜市', to: '/area/niihama' },
  { label: '西条市', to: '/area/saijo' },
  { label: '大洲市', to: '/area/ozu' },
  { label: '西予市', to: '/area/seiyo' },
  { label: '八幡浜市', to: '/area/yawatahama' },
  { label: '四国中央市', to: '/area/shikokuchuo' },
  { label: '久万高原町', to: '/area/kumakogen' },
];

export const PAGE_SIZE = 30;
export const directoryPath = page => page === 1 ? '/ehime-subsidy/' : '/ehime-subsidy/page/' + page;

export function directoryRows(items) {
  const priority = ['公募中', '予告', '要確認', '受付終了'];
  return items.map(item => ({ ...item, status: getApplicationStatus(item) }))
    .sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status) || b.id - a.id);
}
