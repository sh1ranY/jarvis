// A fictional coastal survey. People, places, devices and readings are invented.
// Languages are mixed on purpose, because the private archive is too.
export const archive=[
  {id:'log-01',date:'2026-03-02',title:'北湾浮标 布放记录',text:'北湾浮标今天上午放到 A7 点位，水深 14 米。采样间隔先设成 30 分钟，电池满电。林澄负责校准。'},
  {id:'log-02',date:'2026-03-09',title:'North Bay buoy: first week',text:'The buoy at A7 returned 334 of 336 expected readings. Two readings were lost during the storm on 6 March. The sampling interval is still 30 minutes.'},
  {id:'log-03',date:'2026-03-16',title:'浮标采样间隔调整',text:'为了看清涨潮的过程，从 3 月 16 日起，北湾浮标的采样间隔从 30 分钟改成 10 分钟。预计电池只能撑 40 天。'},
  {id:'log-04',date:'2026-04-20',title:'Battery swap at A7',text:'Replaced both cells on the North Bay buoy. The old pack read 11.2 V under load. The new pack read 12.9 V. Next swap is due before 30 May.'},
  {id:'mail-05',date:'2026-04-22',title:'Re: zero offset / 零点偏差',text:'From Yu Fan: the tide staff and the buoy disagree by 3 cm at low water, but match at high water. Please keep both raw series until we have checked the mooring.'},
  {id:'log-06',date:'2026-04-25',title:'固定桩检查',text:'退潮时下水看了岸边的固定桩，西侧那根往外歪了大约两度，螺栓松了一颗。已经拧紧并拍照，零点等下次低潮再核。'},
  {id:'log-07',date:'2026-05-03',title:'Zero offset resolved',text:'After the post was tightened, the staff and the buoy agree within 0.5 cm across a full tidal cycle. The 3 cm offset came from the leaning post, not from the sensor.'},
  {id:'plan-08',date:'2026-02-18',title:'Survey plan, spring season',text:'Objectives: water level at three sites, shoreline position along White Sand Bank, and underwater sound near the lighthouse. Budget covers two buoys and one hydrophone.'},
  {id:'plan-09',date:'2026-05-10',title:'春季调查计划 第二版',text:'取消第三个水位点，把省下的钱用来租第二只水听器。白沙岸线复测从 5 月推迟到 6 月春潮之后。'},
  {id:'shore-10',date:'2026-04-12',title:'白沙岸线 样方记录',text:'今天量了 40 个样方。北端新堆出一条沙脊，入海口的水道往西偏了大约 6 米。旧木桩大半埋住，只能从堤顶两块标石拉线。'},
  {id:'shore-11',date:'2026-06-08',title:'White Sand Bank resurvey',text:'Forty quadrats remeasured after the spring tide. The new ridge at the north end has lost a third of its height. The inlet channel moved back east by 2 m.'},
  {id:'sound-12',date:'2026-04-02',title:'Hydrophone noise floor',text:'The rented hydrophone shows a hum at 50 Hz whenever the laptop is charging. Running on battery removes it. Keep the charger ashore.'},
  {id:'sound-13',date:'2026-05-21',title:'雾岛灯塔 水下录音',text:'在灯塔南侧录了六小时。凌晨三点以后能听到鼓虾，背景声明显变响。渡轮经过时整段会盖住，要按船期剪掉。'},
  {id:'code-14',date:'2026-05-14',title:'Deduplicate transmissions',text:'The shore receiver sometimes stores one packet twice after a reconnect. The importer now drops rows with the same buoy ID and timestamp. 118 duplicate rows were removed from March.'},
  {id:'code-15',date:'2026-05-15',title:'时间戳时区问题',text:'岸上接收机写的是本地时间，浮标写的是 UTC，夏令时开始后两边差一个小时。导入时统一换成 UTC，原始文件不动。'},
  {id:'mail-16',date:'2026-05-18',title:'Harbour permit',text:'The harbour office approved the pier access permit until 31 August. Night work needs a phone call one day ahead. The permit number is on the paper copy in the blue folder.'},
  {id:'mail-17',date:'2026-05-27',title:'水听器归还',text:'租的那只水听器 6 月 20 日前要还，逾期一天收 15 英镑。盒子里少一个密封圈，还之前要补上。'},
  {id:'chat-18',date:'2026-03-15',title:'聊天：要不要改采样间隔',text:'我说 30 分钟太粗，涨潮那一段只有几个点。对方建议 5 分钟，我担心电池，最后定 10 分钟。'},
  {id:'log-19',date:'2026-05-29',title:'第二次换电池',text:'A7 的电池提前一天换了，旧的一组带载 11.4 伏。甲板上有一只备用浮标，密封圈是新的，还没有编号。'},
  {id:'log-20',date:'2026-06-02',title:'Biofouling on the float',text:'Barnacles cover about a third of the float at A7. The waterline sits 1 cm lower than in March. Scraped clean and repainted below the line.'},
  {id:'note-21',date:'2026-06-11',title:'写报告的提纲',text:'先写水位，再写岸线，最后写声音。水位那章要说明零点偏差是怎么查出来的，图用 10 分钟的数据，风暴那两个缺测点要标出来。'},
  {id:'note-22',date:'2026-06-14',title:'Figure checklist',text:'Label units on every axis. State the time zone. Mark missing readings with a gap and never with a straight line. Use the same colour for A7 in every chart.'},
  {id:'field-23',date:'2026-04-28',title:'出海安全清单',text:'两人以上才下水。浪高超过一米不出海。对讲机、救生衣、备用绳都要点过。回来以后在码头签名。'},
  {id:'field-24',date:'2026-06-05',title:'Weather window',text:'Trips are limited to wind below 12 knots. The forecast allows 8 June and 9 June. After that a front arrives and the sea stays rough for a week.'}
];

// The notes a person would open to answer each question. Written together with
// the archive, so this checks the wiring. It does not estimate accuracy.
export const questions=[
  {q:'北湾浮标多久采一次样？',want:['log-03']},
  {q:'How often does the buoy record now?',want:['log-03']},
  {q:'为什么水位尺和浮标读数对不上？',want:['mail-05','log-07']},
  {q:'What caused the three centimetre mismatch?',want:['log-07','mail-05']},
  {q:'谁决定用十分钟的？',want:['chat-18']},
  {q:'充电的时候录音里有杂音',want:['sound-12']},
  {q:'灯塔那边晚上能听到什么',want:['sound-13']},
  {q:'同一条数据收到了两次怎么办',want:['code-14']},
  {q:'daylight saving broke the timestamps',want:['code-15']},
  {q:'码头通行证什么时候到期',want:['mail-16']},
  {q:'when must the rented microphone go back?',want:['mail-17']},
  {q:'A7 battery voltage',want:['log-04','log-19']},
  {q:'浮标上长东西了',want:['log-20']},
  {q:'What sea conditions stop us going out?',want:['field-23','field-24']},
  {q:'岸线第二次量的结果',want:['shore-11']},
  {q:'how should gaps in the data be drawn?',want:['note-22','note-21']}
];
