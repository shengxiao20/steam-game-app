// Local 24px stroke icons. Names are checked by TypeScript at each call site.
export const iconPaths = {
  library: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  search: ['M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z', 'm16.5 16.5 4.5 4.5'],
  'chevron-down': ['m6 9 6 6 6-6'],
  'chevron-left': ['m15 6-6 6 6 6'],
  'chevron-right': ['m9 6 6 6-6 6'],
  'arrow-left': ['M19 12H5', 'm11 6-6 6 6 6'],
  external: ['M14 3h7v7', 'm21 3-10 10', 'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'],
  reset: ['M3 10a9 9 0 1 1 2.7 8.4', 'M3 3v7h7'],
  user: ['M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z', 'M4 21v-2a8 8 0 0 1 16 0v2'],
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
  'log-out': ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 7 5 5-5 5', 'M21 12H9'],
  plus: ['M12 5v14', 'M5 12h14'],
  message: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z'],
  calendar: ['M3 5h18v16H3z', 'M16 3v4', 'M8 3v4', 'M3 11h18'],
  edit: ['m16 3 5 5-12 12H4v-5L16 3Z', 'm14 5 5 5'],
  trash: ['M3 6h18', 'M9 6V3h6v3', 'm5 6 1 15h12l1-15', 'M10 10v7', 'M14 10v7'],
  'eye-off': ['m3 3 18 18', 'M6 6C3.5 8 2 12 2 12s4 7 10 7c2.2 0 4.1-.7 5.7-1.7', 'M10 5.2A12 12 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-2.3 3.1', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
  save: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z', 'M7 3v6h10V3', 'M7 21v-8h10v8'],
  close: ['m6 6 12 12', 'M18 6 6 18'],
} as const;

export type IconName = keyof typeof iconPaths;
