"""No microphone, network, installed voice package or recognizer model is required."""
from pathlib import Path
import tempfile, os, unittest, sys
import numpy as np
from types import SimpleNamespace
from local_asr import InstalledSpeech, select_result, action_key, safe_repair, course_codes, signature, need_whisper

class Choices(unittest.TestCase):
    def test_only_a_spelling_dispute_can_resolve_an_exact_task_command(self):
        from focus import corroborated, terms
        for fmt in ['你可以把{}面板给我打开吗', '请你帮我打开一下{}面板', '帮我把{}面板调出来']:
            base,alt,other = [fmt.format(label) for label in ['待办', '代办', '带办']]
            good = select_result(alt,base,other)
            self.assertFalse(good.uncertain)
            self.assertIn(good.text,[alt,base,other])
            self.assertTrue(corroborated(good.text,[alt,base,other]))
            self.assertEqual(terms(good.text),base)
            for wrong in ('别'+base, '老师说'+base, base+'并发出去', fmt.format('学习'), base.replace('打开','关闭').replace('调出来','收起')):
                self.assertTrue(select_result(alt,base,wrong).uncertain,wrong)
            self.assertTrue(select_result('',base,'').uncertain)


    def test_study_homophones_never_extend_instructions(self):
        from words import Vocabulary
        v = Vocabulary([], ['数据板'])
        raw = '数据库事物的隔离级别'
        self.assertEqual(safe_repair('可恢复，事物一，脏毒', v), '可恢复，事务一，脏读')
        self.assertEqual(safe_repair('可恢复的事物', Vocabulary([], ['级联回滚'], ['事物'])), '可恢复的事物')
        self.assertEqual(safe_repair(raw, v), '数据库事务的隔离级别')
        self.assertEqual(safe_repair('两阶段锁，脏毒', v), '两阶段锁，脏读')
        for line in ('这是一件事物', '数据库里所有事物', '可以恢复的事物', '数据库里有十五条', '这是冲击响应',
                     '给你发个消息说'+raw, '打开'+raw, raw+'.pdf', '《'+raw+'》',
                     '另存为文件'+raw, '把'+raw+'发给小明'):
            self.assertEqual(safe_repair(line, v), line)
        for limited in (Vocabulary(), Vocabulary([], ['数据板'], ['事物'])):
            self.assertEqual(safe_repair(raw, limited), raw)
        self.assertEqual(safe_repair('这是一件事物', Vocabulary([], ['事务'])), '这是一件事物')

    def test_disputed_question_does_not_authorize_commands(self):
        from local_asr import disputed_question
        a = '你知道是谁跟你做对象热爱结婚吗'
        b = '你知道是谁给你做相要结婚吗'
        self.assertTrue(disputed_question(a, b))
        self.assertTrue(disputed_question(a, b, '你知道是谁给你做的向量切分吗'))
        self.assertFalse(disputed_question(a, a))
        self.assertFalse(disputed_question(a, b.replace('谁', '什么')))
        for text in ('贾维斯', '帮我打开', '别', '下载', '发送', '关闭', '播放', '暂缓',
                     '删除', '给你发', '原话', '12', '三百', '二', 'ELEC', '复制', '部署'):
            with self.subTest(text=text):
                self.assertFalse(disputed_question(a, b, '你知道是谁'+text+'向量切分吗'))
                self.assertFalse(disputed_question(a, b+text))
        self.assertFalse(disputed_question(a,'他说你知道是谁给你做向量吗'))

    def test_confirm_whole_technical_question(self):
        from local_asr import confirm_terms, Decision
        fast = '你知道是谁跟你做嘴像恋结婚吗'
        apple = '你知道是谁给你做的像亮切分吗'
        other = '你知不知道是谁跟你坐在向量切分吗'
        actual = Decision(fast, 'sensevoice')
        vocab = SimpleNamespace(glossary=['向量切分'], repair=lambda s:s.replace('像亮切分','向量切分'))
        apply = lambda m,words:confirm_terms(actual, fast, apple, m, words)
        self.assertEqual(apply(other,vocab), Decision(apple,'apple'))
        for x in ('',other.replace('向量切分','其他术语'),other+'发给他',other+'12元',other+'不要',other+'打开'):
            self.assertEqual(apply(x,vocab),actual)
        for words in (None, SimpleNamespace(), SimpleNamespace(glossary=[],repair=vocab.repair)):
            self.assertEqual(apply(other,words),actual)
        uncertain = Decision(fast,'sensevoice',True)
        self.assertEqual(confirm_terms(uncertain,fast,apple,other,vocab),uncertain)

    def test_equivalent(self):
        pairs=[('明早八点提醒我','明早 08:00 提醒我。'),
               ('明早八点半提醒我','明早 8:30 提醒我'),
               ('发送 1,000 份','发送1000份'),
               ('明天九点十五分设个闹钟','明天9:15设个闹钟')]
        for a,b in pairs:
            with self.subTest(a=a):
                self.assertEqual(action_key(a),action_key(b))
                self.assertFalse(select_result(a,b,'').uncertain)
    def test_conflict(self):
        for a,b in [('发给小陈','发给小程'),('明早八点提醒我','明早八点半提醒我'),
                    ('不要提交作业','提交作业'),('发给甲','发给乙'),('设个闹钟',''),
                    ('发布-3.1%','发布+3.1%'),('发送5元','发送5美元'),('支付1.00','支付100'),
                    ('把任务转发到组里','别把任务转发到组里'),
                    ('提醒我下午五点去上课','提醒我上午五点去上课'),
                    ('提醒我明天去实验室','提醒我后天去实验室'),
                    ('发送一份','发送两份'),('提醒我改名为A','提醒我改名为B')]:
            with self.subTest(a=a,b=b):
                r=select_result(a,b,a if b else '')
                self.assertIn(r.text,{a,b})
                self.assertTrue(r.uncertain)
    def test_repair(self):
        for a,b in [('不去','去'),('我不要','我要'),('请查一下','请删一下'),
                    ('发给谁','发给某人'),('数值3.1','数值31'),('ENGR203','ENGR223'),
                    ('降了5%','降了5'),('电压-5 V','电压5 V')]:
            with self.subTest(a=a,b=b):
                self.assertEqual(safe_repair(a,SimpleNamespace(repair=lambda _:b)),a)
        self.assertEqual(safe_repair('向量引素',SimpleNamespace(repair=lambda _:'向量因素')),'向量因素')
    def test_not_inventing_course(self):
        for a,b in [('csci二零七','CSCI207'),('engr 二百零三','ENGR203'),('二零七','二零七'),
                    ('CSCI2019','CSCI2019'),('ENGR-二一一','ENGR211'),('ENGR二二三','ENGR223')]:
            with self.subTest(a=a):self.assertEqual(course_codes(a),b)
        self.assertEqual(signature('一百二十三'),'123')
        self.assertNotEqual(signature('三百八'),signature('三百零八'))
    def test_course_disagreement(self):
        self.assertTrue(select_result('查一下 ENGR203','查一下 ENGR223','').uncertain)
        self.assertTrue(select_result('查一下 ENGR203','查一下 CSCI203','').uncertain)
        self.assertFalse(select_result('查一下 ENGR二百零三','查一下 engr203','').uncertain)
        self.assertFalse(select_result('拿到两百零三','拿到203','').uncertain)
    def test_local_noun_disagreement(self):
        self.assertTrue(need_whisper('你把我这数据本打开','你把我的数据板打开'))
        self.assertTrue(need_whisper('数据版打开','数据盘打开'))
        self.assertFalse(need_whisper('我的数据板打开','我的数据板打开。'))
        self.assertFalse(need_whisper('然后每天如果有新的数据进来','然后每天如果有新一个数据进来'))
        for guesses in [('你把我这数据本打开','你把我的数据板打开','你把我的数据板搅开'),
                        ('你把我的数据版打开','你把我的数据板打开。','')]:
            r=select_result(*guesses,['数据板'])
            self.assertIn(r.text,guesses)
            self.assertIn('数据板打开',r.text)
            self.assertFalse(r.uncertain)
        r=select_result('是谁给你做的对象','是谁跟你做的项链切分','是谁跟你做的向量切分？',['向量切分'])
        self.assertIn('向量切分',r.text)
        self.assertFalse(r.uncertain)
        # 不能把提示中有、实际候选中没有的词写进转写。
        r=select_result('点开数据盘','打开数据盘','打开数据盘',['数据板'])
        self.assertEqual(r.text,'打开数据盘')
        self.assertFalse(r.uncertain)

    def test_panel_evidence_never_overrides_conflict(self):
        cmd='你把我的数据板打开'
        for other in ['别打开数据板','你把我的数据盘打开','你把我的数据表打开','你把我的数据库打开',
                      '打开数据包','老王你把我的数据板打开','他说你把我的数据板打开',
                      '你把我的数据板关上','请打开学习板','把数据板发给同事','嘿Siri帮我打开数据板']:
            with self.subTest(other=other):
                r=select_result(cmd,other,cmd,['数据板'])
                self.assertTrue(r.uncertain)
        self.assertTrue(select_result('你把我这数据也带下开','你把我的树嗨',cmd,['数据板']).uncertain)
        self.assertFalse(select_result('能不能打开数据板','能不能打开数据板','','').uncertain)
        self.assertFalse(select_result('你不要打开数据板','你不要打开数据板。','').uncertain)
        self.assertTrue(select_result('','',cmd,['数据板']).uncertain)

    def test_only_retry_clear_direct_panel_request(self):
        from local_asr import retry_panel,confirms_panel
        near='你把我的数据板脚开'
        self.assertEqual(retry_panel((near,'你把我这数据本打开','')),'数据板')
        for wrong in ['打开我的数据盘','请把我的数据表打开','把学习板打开','你别把我的数据板打开',
                      '你把我的数据板绕开','小李帮我把数据板打开','贾维斯你转发数据板','把数据板关闭']:
            self.assertFalse(retry_panel((near,wrong,'你把我这数据本打开')),wrong)
        for target,text,uncertain,ok in [('数据板','你把我的数据板打开',False,True),
                       ('数据板','你把我的数据板打开',True,False),('学习板','你把我的数据板打开',False,False),
                       ('数据板','把我的数据盘打开',False,False),('数据板','别打开数据板',False,False)]:
            result=SimpleNamespace(text=text,uncertain=uncertain,engine='adaptive/mlx')
            self.assertEqual(confirms_panel(result,target),ok)
        keep=select_result('麻烦你打开数据版给我看看','麻烦你开数据的给我看看','麻烦你找开数据板给我看看。')
        self.assertIn('打开数据版',keep.text)
        self.assertFalse(keep.uncertain)
        tech=select_result('是谁陪你作嘴像恋爱结婚','是谁给你做对象要些婚','是谁跟你做的向量切分?',['向量切分'])
        self.assertIn('向量切分',tech.text)

    def test_route_priorities(self):
        self.assertTrue(need_whisper('发给张小丽','发给张晓丽'))
        self.assertFalse(need_whisper('看看今天的项目','看看今年的项目'))
        self.assertTrue(select_result('嘿西瑞开个灯','嘿 Siri 开个灯','A系列开个灯').text.startswith('嘿 Siri'))
    def test_routing(self):
        self.assertTrue(need_whisper('engr211','engr223'))
        self.assertTrue(need_whisper('请发送2元','请发送-2元'))
        self.assertTrue(need_whisper('','今天'))
        self.assertFalse(need_whisper('你还好吗？','你还好吗'))
        self.assertEqual(select_result('','好好好好好好好好好好','').text,'')
        self.assertEqual(select_result('','', 'x'*2100).text,'')
        self.assertFalse(select_result('怎么解释这个公式','怎么理解这个公式','').uncertain)

class Pipe(unittest.TestCase):
    def run_fake(self,src,success=False):
        with tempfile.TemporaryDirectory() as td:
            target=Path(td)/'helper'
            fd=os.open(target,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o700)
            with os.fdopen(fd,'w') as fp:
                fp.write('import json,sys,time\n'+src+'\n')
            # The checkout or virtual environment may contain spaces.
            svc=InstalledSpeech(sys.executable,timeout=.55,cooldown=2,args=('-B',str(target)))
            data=np.zeros(40000,dtype=np.float32)
            try:
                self.assertIsNone(svc.submit(np.zeros(41*16000,dtype=np.float32)))
                req=svc.submit(data)
                self.assertIsNone(svc.submit(data))
                v=req.result(timeout=2.5)
                self.assertEqual(v,'确认' if success else '')
                if not success:
                    self.assertIsNone(svc.submit(data))
                    self.assertIsNone(svc._process)
                else:
                    self.assertEqual(svc.submit(data).result(timeout=2),'确认')
            finally:
                svc.close()
                svc.close()
                self.assertIsNone(svc.submit(data))
    def test_valid(self):
        self.run_fake('print(json.dumps(dict(text="ready")),flush=True)\nfor s in sys.stdin:\n q=json.loads(s);print(json.dumps(dict(text="确认",id=q["id"])),flush=True)',True)
    def test_malformed(self):
        self.run_fake('print("broken",flush=True)')
    def test_missing_reply(self):
        self.run_fake('print(json.dumps(dict(text="ready")),flush=True)\ntime.sleep(5)')
    def test_mismatched(self):
        self.run_fake('print(json.dumps(dict(text="ready")),flush=True)\nsys.stdin.readline();print(json.dumps(dict(text="previous",id=0)),flush=True)')
    def test_closed(self):
        svc=InstalledSpeech('/nonexistent-speech-test')
        try:self.assertIsNone(svc.submit(np.zeros(1,dtype=np.float32)))
        finally:svc.close()

if __name__=='__main__':unittest.main()

class PanelObjectDisagreement(unittest.TestCase):
    def test_panel_vs_edition(self):
        for other in ['打开数据版本','打开软件的数据版','打开学习版的安装包']:
            target = '打开学习板' if '学习' in other else '打开数据板'
            self.assertTrue(select_result(target,other,target).uncertain,other)
