import html
import unittest
import json
from offline_maps import topics, embedded_notes

def sample(body, attr='srcdoc'):
    return '<iframe '+attr+'="'+html.escape(body,quote=True)+'"></iframe>'


def structured(l='采样次数'):
    return '''const data=[{id:'first',name:'第一讲',question:'要检查什么？',topics:[
    ['method','测量的方法','先读实验要求',[[LABEL,'每组做三次']]]]}];'''.replace('LABEL',json.dumps(l))


class TestMap(unittest.TestCase):
    def test_embedded(self):
        for k in ('srcdoc','data-srcdoc'):
            r=embedded_notes(sample('<h2>实验课</h2><p>采样前先让放大器完成预热。</p><script>'+structured()+'</script>',k))
            self.assertIn('测量的方法',r)
            self.assertIn('每组做三次',r)
            self.assertNotIn('const data',r)

    def test_scripts(self):
        source='<head><title>hidden</title></head><h2>Digital signal processing</h2><details><summary>First measurement</summary><p>Trace the positive leads.</p></details>'
        out=embedded_notes(sample(source+'<div hidden>hidden<div>nested</div>hidden</div><script>var password="never"</script><style>.hidden{}</style><input value="never">'+sample('hidden'*20)))
        self.assertNotIn('hidden',out)
        self.assertNotIn('nested',out)
        self.assertNotIn('never',out)
        self.assertIn('### First measurement',out)
        self.assertEqual(out.count('positive'),1)
        self.assertNotIn('div',out)

    def test_only_data(self):
        self.assertEqual(topics(structured().replace("'第一讲'",'loadData()')),'')
        self.assertEqual(topics(structured().replace("id:", "id:'other',id:")),'')
        self.assertEqual(topics(structured().replace("topics:", "unknown:")),'')
        self.assertEqual(topics(structured().replace("];", "].map(fn);")),'')
        self.assertEqual(topics(structured('https://example.invalid/')),'')
        self.assertEqual(topics(structured('<img src="x">')),'')
        self.assertEqual(topics('const data='+'['*9000+']'*9000+';'),'')
        self.assertEqual(topics('const data=[{a:window.title}];'),'')

    def test_no_external(self):
        inner=sample('not allowed '*10)
        for attr in ['src="https://example.invalid"', 'hidden', 'style="display: none"', 'aria-hidden="true"']:
            self.assertFalse(embedded_notes(inner.replace('<iframe','<iframe '+attr)))
        self.assertFalse(embedded_notes('<template>'+inner+'</template>'))
        self.assertFalse(embedded_notes('<script>'+inner+'</script>'))
        self.assertFalse(embedded_notes(sample('<p>'+'a'*1500000+'</p>')))

    def test_repeat(self):
        content=sample('<p>Check that each code path is covered by this test.</p>')
        self.assertEqual(embedded_notes(content+content).count('Check'),1)


class TestIncompleteFile(unittest.TestCase):
    def test_pdf_requires_both_signals(self):
        import tempfile
        from extract import incomplete_file
        with tempfile.NamedTemporaryFile() as f:
            tail=b"endobj\nxref\n0 3\ntrailer\nstartxref\n180000\n%%EOF\n"
            for data,expected in [(b"tail\n"+tail,True),(b"%PDF-1.7\n"+tail,False),
                                  (tail.replace(b"180000",b"3"),False),(b"not a PDF",False)]:
                f.seek(0); f.truncate(); f.write(data); f.flush()
                self.assertEqual(incomplete_file(f.name,'.pdf'),expected)

    def test_zip_fragment_and_complete_replacement(self):
        from extract import incomplete_file
        import tempfile, zipfile, io
        z=io.BytesIO()
        with zipfile.ZipFile(z,'w') as file:
            file.writestr('word/document.xml','abc'*1000)
        full=z.getvalue()
        with tempfile.NamedTemporaryFile() as f:
            for data,expected in [(full[2000:],True),(full,False),(b'not an archive',False)]:
                f.seek(0); f.truncate(); f.write(data); f.flush()
                self.assertEqual(incomplete_file(f.name,'.docx'),expected)
                self.assertFalse(incomplete_file(f.name,'.xlsx'))

if __name__=='__main__':
    unittest.main()
