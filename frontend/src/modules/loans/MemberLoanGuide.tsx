import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleHelp, X } from 'lucide-react';
import { MemberLoanGuidePreview, type LoanGuidePreviewTarget } from './MemberLoanGuidePreview';

export type LoanGuideWorkspace = 'shareholders' | 'loans';

type GuideStep = { title: string; description: string } & (
  | { workspace: 'shareholders'; target: string; fallbackTarget?: string }
  | { workspace: 'loans'; target: LoanGuidePreviewTarget }
);

const STEPS: GuideStep[] = [
  {
    workspace: 'shareholders', target: 'land-paper', fallbackTarget: 'land-paper-details',
    title: 'Submit your land paper',
    description: 'Choose the original or notarized land paper, attach a clear PDF or photo, and select Upload land paper. You can view your submitted documents here.',
  },
  {
    workspace: 'shareholders', target: 'membership-approval',
    title: 'Check membership approval',
    description: 'Your loan processor reviews the land paper. Check this status to see when membership is approved.',
  },
  {
    workspace: 'shareholders', target: 'share-capital',
    title: 'Verify your share capital',
    description: 'After approval, your loan processor records your contributions. Loans unlock when verified share capital reaches the required amount.',
  },
  {
    workspace: 'loans', target: 'apply',
    title: 'Apply for a loan',
    description: 'Open the application, choose an amount and term, and review the fixed interest rate, installments, and total repayment before submitting.',
  },
  {
    workspace: 'loans', target: 'applications',
    title: 'Track approval and disbursement',
    description: 'Check Applications for the decision. Once the loan processor releases the funds, the account and installment schedule appear in Loans.',
  },
  {
    workspace: 'loans', target: 'next-payment',
    title: 'Repay in installments',
    description: 'Check your next due date and payment schedule in Loans. Your loan processor records repayments, and your contract’s fixed interest rate stays the same.',
  },
];

const VIEWPORT_GAP = 12;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function MemberLoanGuide({ workspace, loanAccess, onNavigate, onClose }: {
  workspace: LoanGuideWorkspace;
  loanAccess: boolean;
  onNavigate: (workspace: LoanGuideWorkspace) => void;
  onClose: () => void;
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const step = STEPS[stepIndex];
  const showPreview = step.workspace === 'loans';
  const pictured = !showPreview && workspace === 'shareholders' ? targetRect : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (!showPreview && workspace !== 'shareholders') onNavigate('shareholders');
  }, [workspace, showPreview, onNavigate]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const measure = () => setCardHeight(card.offsetHeight);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(card);
    return () => resize.disconnect();
  }, []);

  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [stepIndex]);

  useLayoutEffect(() => {
    setTargetRect(null);
    if (step.workspace !== 'shareholders' || workspace !== 'shareholders') return;

    const main = document.getElementById('argivit-workspace');
    if (!main) return;
    let target: HTMLElement | null = null;
    const measure = () => {
      const rect = target?.getBoundingClientRect();
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      setTargetRect(rect && rect.width && rect.height && rect.bottom > 56 && rect.top < window.innerHeight ? rect : null);
    };
    const resize = new ResizeObserver(measure);
    const locate = () => {
      const next = main.querySelector<HTMLElement>('[data-loan-guide="' + step.target + '"]')
        ?? (step.fallbackTarget ? main.querySelector<HTMLElement>('[data-loan-guide="' + step.fallbackTarget + '"]') : null);
      if (target && target !== next) resize.unobserve(target);
      if (next && next !== target) {
        resize.observe(next);
        next.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
      target = next;
      measure();
    };

    locate();
    const content = new MutationObserver(locate);
    content.observe(main, { childList: true, subtree: true });
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      content.disconnect();
      resize.disconnect();
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [step, workspace]);

  const width = Math.min(360, viewport.width - VIEWPORT_GAP * 2);
  const target = pictured ? {
    left: clamp(pictured.left - 5, 0, viewport.width),
    right: clamp(pictured.right + 5, 0, viewport.width),
    top: clamp(pictured.top - 5, 56, viewport.height),
    bottom: clamp(pictured.bottom + 5, 56, viewport.height),
  } : null;
  const targetCenter = target ? (target.left + target.right) / 2 : viewport.width / 2;
  const below = target && viewport.height - target.bottom >= cardHeight + 22 + VIEWPORT_GAP;
  const above = target && target.top >= cardHeight + 22 + VIEWPORT_GAP;
  const leftOfTarget = target && target.left >= width + 22 + VIEWPORT_GAP;
  const rightOfTarget = target && viewport.width - target.right >= width + 22 + VIEWPORT_GAP;
  let left = clamp(targetCenter - width / 2, VIEWPORT_GAP, viewport.width - width - VIEWPORT_GAP);
  let top = clamp((viewport.height - cardHeight) / 2, VIEWPORT_GAP, viewport.height - cardHeight - VIEWPORT_GAP);
  let Pointer: typeof ArrowUp | undefined;
  let pointerPosition: { left: number; top: number } | undefined;
  if (target && (below || above)) {
    top = below ? target.bottom + 22 : target.top - cardHeight - 22;
    Pointer = below ? ArrowUp : ArrowDown;
    pointerPosition = {
      left: clamp(targetCenter - 10, left + 10, left + width - 30),
      top: below ? top - 21 : top + cardHeight + 1,
    };
  } else if (target && (rightOfTarget || leftOfTarget)) {
    left = rightOfTarget ? target.right + 22 : target.left - width - 22;
    top = clamp((target.top + target.bottom - cardHeight) / 2, VIEWPORT_GAP, viewport.height - cardHeight - VIEWPORT_GAP);
    Pointer = rightOfTarget ? ArrowLeft : ArrowRight;
    pointerPosition = {
      left: rightOfTarget ? left - 21 : left + width + 1,
      top: clamp((target.top + target.bottom) / 2 - 10, top + 3, top + cardHeight - 23),
    };
  } else if (target) {
    top = target.top > viewport.height - target.bottom ? VIEWPORT_GAP : viewport.height - cardHeight - VIEWPORT_GAP;
  }

  const lastStep = stepIndex === STEPS.length - 1;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="loan-guide-title"
      aria-describedby="loan-guide-description"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden overscroll-contain border-0 bg-transparent p-0 backdrop:bg-transparent"
    >
      <div className={showPreview
        ? 'flex h-full min-h-0 flex-col gap-3 bg-slate-950/75 p-3 md:grid md:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)] md:gap-4 md:p-5'
        : undefined}>
        {step.workspace === 'loans' ? (
          <MemberLoanGuidePreview target={step.target} />
        ) : (
          <>
            {target ? (
              <div aria-hidden="true" className="pointer-events-none absolute rounded-xl ring-2 ring-emerald-300"
                style={{
                  left: target.left, top: target.top, width: target.right - target.left, height: target.bottom - target.top,
                  boxShadow: '0 0 0 150vmax rgba(2, 6, 23, .72)',
                }} />
            ) : <div aria-hidden="true" className="absolute inset-0 bg-slate-950/75" />}
            {Pointer && (
              <Pointer aria-hidden="true" className="absolute h-5 w-5 text-emerald-300" style={pointerPosition} />
            )}
          </>
        )}

        <div ref={cardRef} style={showPreview ? undefined : { left, top, width }}
          className={`overflow-auto rounded-2xl border border-emerald-100 bg-white p-4 shadow-xl sm:p-5 ${
            showPreview ? 'max-h-[55dvh] shrink-0 md:max-h-full md:self-center' : 'absolute max-h-[calc(100dvh-24px)]'
          }`}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <CircleHelp aria-hidden="true" className="h-4 w-4" /> Loan guide <span aria-hidden="true">·</span> {stepIndex + 1} of {STEPS.length}
            </p>
            <button type="button" aria-label="Close loan guide" onClick={onClose}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100">
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
          <h2 id="loan-guide-title" ref={headingRef} tabIndex={-1} className="font-display text-lg font-bold text-slate-950">{step.title}</h2>
          <p id="loan-guide-description" className="mt-1.5 text-sm leading-relaxed text-slate-700">
            {step.description}
          </p>
          {showPreview && !loanAccess && step.target === 'apply' && (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-[#14532D]">
              You can apply after your membership and required share capital are verified.
            </p>
          )}
          <div className="mt-4 flex items-center justify-between gap-3">
            {stepIndex > 0 ? (
              <button type="button" onClick={() => setStepIndex(stepIndex - 1)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
                <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
              </button>
            ) : <div />}
            <button type="button" onClick={lastStep ? onClose : () => setStepIndex(stepIndex + 1)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#15803D] px-4 text-sm font-semibold text-white hover:bg-[#166534]">
              {lastStep ? 'Done' : <>Next <ArrowRight aria-hidden="true" className="h-4 w-4" /></>}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
