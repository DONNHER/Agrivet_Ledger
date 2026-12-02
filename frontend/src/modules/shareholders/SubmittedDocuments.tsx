import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, X } from 'lucide-react';
import { formatDateTime } from '../../lib/productAssets';
import { downloadVerificationDocument, fetchVerificationDocument } from '../../lib/verificationDocuments';
import { toast } from '../../stores/toast-store';
import type { LandPaperType, ShareholderDocument } from '../../types/domain';
import { StatusLabel } from '../../components/ui/StateViews';

export const LAND_PAPERS: Record<LandPaperType, string> = {
  original_land_paper: 'Original land paper',
  notarized_land_paper: 'Notarized land paper',
};

export function isLandPaper(type: ShareholderDocument['document_type']): type is LandPaperType {
  return type === 'original_land_paper' || type === 'notarized_land_paper';
}

export function documentLabel(type: ShareholderDocument['document_type']) {
  return isLandPaper(type) ? LAND_PAPERS[type] : type.replaceAll('_', ' ');
}

function DocumentPreview({ doc, close }: { doc: ShareholderDocument; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<{ url: string; type: string }>();
  const [error, setError] = useState('');
  const docId = doc.id;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    let url: string | undefined;
    fetchVerificationDocument(docId, request.signal).then((blob) => {
      if (request.signal.aborted) return;
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(blob.type)) {
        setError('Preview is unavailable. Download the file to open it.');
        return;
      }
      url = URL.createObjectURL(blob);
      setPreview({ url, type: blob.type });
    }).catch((reason: unknown) => {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Could not open the preview.');
      }
    });

    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [docId]);

  return (
    <dialog ref={dialog} aria-label="Verification document preview"
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto max-h-[90dvh] w-[min(92vw,48rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl backdrop:bg-slate-900/50">
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <h4 className="break-all font-medium text-slate-900">{doc.file_name}</h4>
        <button type="button" aria-label="Close preview" onClick={close} className="rounded p-1 hover:bg-slate-100">
          <X className="h-5 w-5" />
        </button>
      </div>
      {error ? <p role="alert" className="p-4 text-sm text-red-700">{error}</p>
        : !preview ? <p role="status" className="p-4 text-sm text-slate-600">Loading document…</p>
        : preview.type === 'application/pdf'
          ? <iframe title={doc.file_name} src={preview.url} className="h-[70dvh] w-full" />
          : <img src={preview.url} alt={documentLabel(doc.document_type)} className="mx-auto max-h-[70dvh] max-w-full object-contain" />}
    </dialog>
  );
}

export function SubmittedDocuments({ documents, renderActions }: {
  documents: ShareholderDocument[];
  renderActions?: (doc: ShareholderDocument) => ReactNode;
}) {
  const [previewDoc, setPreviewDoc] = useState<ShareholderDocument | null>(null);
  const download = useMutation({
    mutationFn: downloadVerificationDocument,
    onError: (error) => toast.error(error.message),
  });
  if (!documents.length) return <p className="text-sm text-slate-600">No documents uploaded yet.</p>;

  return (
    <>
      <ul className="divide-y divide-[#E2E8E4]">
        {documents.map((doc) => (
          <li key={doc.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">{documentLabel(doc.document_type)}</p>
              <p className="break-all text-slate-600">{doc.file_name}</p>
              <p className="mt-1 text-slate-500">Submitted {formatDateTime(doc.created_at)}</p>
              {doc.reviewer_remarks && <p className="mt-1 text-slate-700">{doc.reviewer_remarks}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusLabel
                tone={doc.review_status === 'approved' ? 'green' : doc.review_status === 'rejected' ? 'red' : 'amber'}
                label={doc.review_status} />
              {doc.has_file ? (
                <>
                  <button type="button" onClick={() => setPreviewDoc(doc)} aria-label={'View ' + doc.file_name}
                    className="rounded border border-slate-300 px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-50">View</button>
                  <button type="button" disabled={download.isPending} onClick={() => download.mutate(doc)}
                    aria-label={'Download ' + doc.file_name}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <Download className="h-3.5 w-3.5" /> Download
                  </button>
                </>
              ) : <span className="text-slate-600">Attachment unavailable</span>}
              {renderActions?.(doc)}
            </div>
          </li>
        ))}
      </ul>
      {previewDoc && <DocumentPreview key={previewDoc.id} doc={previewDoc} close={() => setPreviewDoc(null)} />}
    </>
  );
}
