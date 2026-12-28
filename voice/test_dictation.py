import unittest
from types import SimpleNamespace
import numpy as np
from dictation import RATE, MAX_TIME, split_note, transcribe_note

class Notes(unittest.TestCase):
    def test_length(self):
        for n in [0, 3999, RATE*MAX_TIME+1]:
            with self.assertRaises(ValueError):
                split_note(np.zeros(n,np.float32),None)
        for bad in (np.zeros((5000,2),np.float32),np.full(8000,np.nan),np.full(8000,np.inf)):
            with self.assertRaises(ValueError):
                split_note(bad,None)
    def test_silence(self):
        class No:
            def transcribe_sync(self,*a,**k):
                raise AssertionError('Do not pass silence to a decoder')
        x=transcribe_note(No(),np.zeros(RATE*180,np.float32))
        self.assertEqual(x['text'],'')
        self.assertFalse(x['uncertain'])
        self.assertEqual(x['segments'][-1]['endMs'],180000)
    def test_every_sample_one_time(self):
        for n in [4000,15999,15*RATE,15*RATE+1,16*RATE,21*RATE,42*RATE+512,180*RATE]:
            x=np.ones(n,np.float32)*.065
            spans=split_note(x,None)
            self.assertEqual(spans[0].start,0)
            self.assertEqual(spans[-1].end,n)
            self.assertTrue(all(a.end==b.start for a,b in zip(spans,spans[1:])))
            self.assertTrue(all(0<s.end-s.start<=15*RATE for s in spans))
            if n>15*RATE:self.assertTrue(all(s.hard for s in spans[:-1]))
    def test_real_pause_and_correction(self):
        x=np.ones(24*RATE,np.float32)*.065
        x[11*RATE:12*RATE]=0
        parts=split_note(x,None)
        self.assertEqual(len(parts),2)
        self.assertTrue(11*RATE<=parts[0].end<=12*RATE)
        self.assertFalse(parts[0].hard)
        class Decoder:
            def __init__(self):
                self.pieces=iter(('改成明天','改成明天，先不发送。'))
            def transcribe_sync(self,s,preferred_engine):
                return SimpleNamespace(text=next(self.pieces),uncertain=False,engine=preferred_engine)
        r=transcribe_note(Decoder(),x)
        self.assertEqual(r['text'].count('改成明天'),2)
        self.assertTrue('先不发送' in r['text'])
        self.assertFalse(r['uncertain'])
    def test_failed_portion_explicit(self):
        class Decoder:
            def transcribe_sync(self,s,preferred_engine):
                raise RuntimeError('simulated')
        r=transcribe_note(Decoder(),np.full(25*RATE,.045,np.float32))
        self.assertEqual(r['text'],'')
        self.assertTrue(r['uncertain'])
        self.assertTrue(all(s['uncertain'] and not s['text'] for s in r['segments']))
    def test_continuous_both_sides_flagged(self):
        class Decoder:
            def transcribe_sync(self,s,preferred_engine):
                return SimpleNamespace(text='不要',uncertain=False,engine='local')
        out=transcribe_note(Decoder(),np.full(18*RATE,.045,np.float32))
        self.assertTrue(all(s['uncertain'] for s in out['segments']))
        self.assertEqual(out['text'],'不要不要')
class ReviewHints(unittest.TestCase):
    @staticmethod
    def draft(line, alt, count=1, engine='mlx'):
        from note_check import review_draft
        rows=[dict(text=line,startMs=1000*i,endMs=1000*(i+1),source=engine) for i in range(count)]
        class Decoder:
            calls=[]
            def transcribe_sync(self,wave,preferred_engine):
                self.calls.append((preferred_engine,len(wave)))
                if isinstance(alt,Exception): raise alt
                return SimpleNamespace(text=alt)
        d=Decoder()
        review_draft(d,np.zeros(RATE*count,np.float32),rows)
        assert all(r['text']==line for r in rows)
        return '\n'.join(rows[0].get('notes',[])),d.calls
    def test_negative_never_added(self):
        self.assertEqual(self.draft('帮我提交作业','别提交作业'),('',[]))
        note,calls=self.draft('别发群礼','你先别发群里')
        self.assertIn('先别发群里',note)
        self.assertEqual(calls,[('sensevoice',RATE)])
        self.assertNotIn('另一种',self.draft('先别发群里','现在就发送')[0])
    def test_do_not_mix_context(self):
        note,calls=self.draft('写讲义312','CSCI203 好了')
        self.assertNotIn('CSCI203',note)
        self.assertIn('三位数字',note)
        self.assertNotIn('CSCI312',self.draft('这节课312','ENGR312 和 CSCI312')[0])
        self.assertIn('CSCI312',self.draft('这节课312','CSCI312')[0])
        self.assertEqual(self.draft('这次跑了312公里','CSCI312')[1],[])
    def test_non_courses_and_scope(self):
        for s in ('测量结果是二百二十三毫符，需要写在实验报告上','这周上课坐203路','上课的教室是211','这门课第311页','这周票价是313英镑','不要猜课号333','实验报告355毫伏','这课件不需要，教室是123','这周课件有234兆','我在学的课程一共是452道题','这学期记录了462字','我还没确认是教室还是课号，课程212','上课不要根据资料猜，号码234','上课的视频长325MB'):
            self.assertEqual(self.draft(s,'CSCI223')[1],[],s)
        self.assertNotIn('ENGR211',self.draft('这门课是211的入门实验和操作记录','这个之后我们这里选择ENGR211另一份笔记就可以了')[0])
        self.assertNotIn('ENGR211',self.draft('这节课211','ENGR211这节课211')[0])
    def test_glossary_stays_isolated(self):
        from note_check import review_draft
        rows=[dict(text='上课前把211的作业交了',startMs=0,endMs=8000,source='adaptive') for _ in range(4)]
        original=object()
        class Decoder:
            words=original
            calls=[]
            def transcribe_sync(self,x,preferred_engine):
                self.calls.append((self.words is original,len(x)))
                if self.words is original:return SimpleNamespace(text='没有课号')
                assert not any(k.isdigit() for k in str(self.words.prompt))
                return SimpleNamespace(text='上课前把ENGR211的作业交了')
        d=Decoder()
        review_draft(d,np.zeros(9*RATE,np.float32),rows)
        self.assertIs(d.words,original)
        self.assertEqual(sum(not b for b,n in d.calls),2)
        self.assertEqual(sum('ENGR211' in ''.join(row['notes']) for row in rows),2)
        self.assertTrue(all(row['text']=='上课前把211的作业交了' for row in rows))
    def test_budget_and_fallback(self):
        note,calls=self.draft('这节课312先别提交',ValueError('no local engine'),count=9)
        self.assertIn('请核对',note)
        self.assertEqual(sum(k=='adaptive' for k,n in calls),3)
        self.assertEqual(sum(k=='sensevoice' for k,n in calls),4)
        self.assertEqual(self.draft('先别提交','不要提交',engine='adaptive/sensevoice')[1],[])

if __name__=='__main__':unittest.main()


class NoteRoute(unittest.TestCase):
    def test_raw_draft_bounds_and_silence(self):
        from note_route import draft
        for size in (0, 7998, 8001, RATE * MAX_TIME * 2 + 2):
            with self.assertRaises(ValueError):
                draft(object(), bytes(size))
        result = draft(object(), bytes(RATE * 2))
        self.assertEqual(result, {'ok': True, 'text': '', 'hints': []})
