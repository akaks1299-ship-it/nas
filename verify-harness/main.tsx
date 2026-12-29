import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { PdfPreview } from '../src/components/PdfPreview';
import { DocxPreview } from '../src/components/DocxPreview';
import { PptxPreview } from '../src/components/PptxPreview';
import { ZipPreview } from '../src/components/ZipPreview';

const FIXTURES = '/nas/verify-v50/fixtures/';

function useFixture(name: string) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetch(`${FIXTURES}${name}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((b) => {
        if (active) setBlob(b);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [name]);
  return { blob, error };
}

function Section({ id, title, blob, error, children }: {
  id: string;
  title: string;
  blob: Blob | null;
  error: string | null;
  children: (blob: Blob) => React.ReactNode;
}) {
  return (
    <section data-harness-section={id} className="rounded-xl bg-white p-4 shadow-sm border border-slate-200">
      <h2 className="text-sm font-bold text-slate-800 mb-2">{title}</h2>
      {error ? (
        <p className="text-xs text-red-600">{error}</p>
      ) : blob ? (
        children(blob)
      ) : (
        <p className="text-xs text-slate-500">불러오는 중...</p>
      )}
    </section>
  );
}

function App() {
  const pdf = useFixture('sample.pdf');
  const docx = useFixture('sample.docx');
  const pptx = useFixture('sample.pptx');
  const zip = useFixture('sample.zip');
  return (
    <main className="mx-auto max-w-4xl p-4 space-y-4">
      <h1 className="text-lg font-bold">v50.12.29 미리보기 검증 하네스</h1>
      <Section id="pdf" title="PDF (합성 테스트 파일)" blob={pdf.blob} error={pdf.error}>
        {(b) => <PdfPreview blob={b} fileName="sample.pdf" />}
      </Section>
      <Section id="docx" title="DOCX (합성 테스트 문서)" blob={docx.blob} error={docx.error}>
        {(b) => <DocxPreview blob={b} fileName="sample.docx" />}
      </Section>
      <Section id="pptx" title="PPTX (합성 테스트 슬라이드)" blob={pptx.blob} error={pptx.error}>
        {(b) => <PptxPreview blob={b} fileName="sample.pptx" />}
      </Section>
      <Section id="zip" title="ZIP (합성 테스트 압축)" blob={zip.blob} error={zip.error}>
        {(b) => <ZipPreview blob={b} fileName="sample.zip" />}
      </Section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
