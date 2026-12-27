// Fictional wiki pages for the coastal survey in archive.js. The frontmatter
// uses the private wiki's Chinese field names, which the checker reads.
export const buoyPage={
  id:'buoy',name:'北湾浮标',type:'项目',aliases:['North Bay buoy','A7','海上哨兵'],
  brief:'4 月 20 日换过电池，零点差 3 cm 还没查清',updated:'2026-04-22',
  refs:{F1:{path:'log-01',title:'北湾浮标 布放记录',date:'2026-03-02',kind:'note'},F3:{path:'log-03',title:'浮标采样间隔调整',date:'2026-03-16',kind:'note'},
    F4:{path:'log-04',title:'Battery swap at A7',date:'2026-04-20',kind:'note'},M5:{path:'mail-05',title:'Re: zero offset / 零点偏差',date:'2026-04-22',kind:'mail'}},
  markdown:`---
名称: 北湾浮标
别名: North Bay buoy、A7、海上哨兵
邮箱: 
类型: 项目
更新: 2026-04-22
一句话: 4 月 20 日换过电池，零点差 3 cm 还没查清
---
**现在**：2026-04-20 换过电池。退潮时水位尺和浮标差 3 cm，原因还没查清，两套原始数据都留着。〔F4〕〔M5〕
## 关键事实
- 浮标在 A7 点位，水深 14 米。〔F1〕
- 采样间隔是 10 分钟，从 2026-03-16 起。〔F3〕
## 时间线
- 2026-04-20 换电池，新电池组 12.9 V。〔F4〕
- 2026-03-02 布放到 A7。〔F1〕
## 没定的和对不上的
- 退潮时水位尺和浮标差 3 cm，原因未知。〔M5〕`
};
export const pages=[buoyPage,
  {id:'shore',name:'白沙岸线',type:'项目',aliases:['White Sand Bank'],brief:'6 月 8 日复测了 40 个样方，北端沙脊矮了三分之一'},
  {id:'sound',name:'水下录音',type:'项目',aliases:['hydrophone','雾岛灯塔'],brief:'灯塔南侧录了六小时，凌晨能听到鼓虾'},
  {id:'linc',name:'林澄',type:'人',aliases:['Lin Cheng'],brief:'负责浮标校准'},
  {id:'permits',name:'码头通行证',type:'事务',aliases:['harbour permit'],brief:'批到 8 月 31 日，夜间作业要提前一天打电话'}
];
export const wikiQuestions=[
  {q:'浮标现在怎么样了',want:'buoy'},{q:'Is the offset at A7 fixed yet?',want:'buoy'},{q:'白沙那边复测结果如何',want:'shore'},
  {q:'灯塔录音录到什么',want:'sound'},{q:'can we work on the pier at night?',want:'permits'},{q:'今天晚饭吃什么',want:null},{q:'tell me a joke',want:null}
];
