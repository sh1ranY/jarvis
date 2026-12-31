// The live host owns device and account access. These examples only select local views.
export const views = ['lesson', 'practice', 'route'] as const;
export type View = typeof views[number];
export function exampleView(raw: unknown): View | undefined {
  if (typeof raw !== 'string' || raw.length > 80) return;
  const s = raw.trim().toLowerCase().replace(/[.!。！]$/, '').replace(/^(?:贾维斯|jarvis)[，,]?\s*/, '');
  if (/^(?:lesson|rc|explain rc|show rc charging|打开教学演示|演示电容充电|讲解)$/.test(s)) return 'lesson';
  if (/^(?:practice|show an example|give me a hint|打开一道例题|讲讲这道题|打开学习台|练习库)$/.test(s)) return 'practice';
  if (/^(?:route|show the route|campus route|演示导航|路线|打开空白导航地图|演示路线)$/.test(s)) return 'route';
}
export const charge = (ms: number) => 5 * -Math.expm1(-Math.max(ms, 0) / 100);
export const sinusoid = (hz: number, sec: number) => Math.cos(2 * Math.PI * hz * sec);
