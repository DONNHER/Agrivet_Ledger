import { useEffect, useState } from 'react';
import {
  Barcode, ClipboardCheck, FileCheck, FileText, HandCoins, Landmark,
  PackageCheck, Receipt, ShoppingBasket, Wallet,
} from 'lucide-react';
import './AuthWorkflowPreview.css';

const SHOP_STEPS = [
  {
    title: 'Browse supplies',
    description: 'Choose products and selling units in the Online Shop.',
    icon: ShoppingBasket,
  },
  {
    title: 'Confirm your pre-order',
    description: 'Reserve your items and get a pickup barcode.',
    icon: PackageCheck,
  },
  {
    title: 'Show your barcode',
    description: 'The cashier scans it to retrieve your order.',
    icon: Barcode,
  },
  {
    title: 'Pay and pick up',
    description: 'Pay cash at the counter and collect your items.',
    icon: Receipt,
  },
];

const LOAN_STEPS = [
  {
    title: 'Review and agree',
    description: 'Accept the data privacy terms to start membership verification.',
    icon: ClipboardCheck,
  },
  {
    title: 'Submit your land paper',
    description: 'Upload a copy of your original or notarized land paper.',
    icon: FileText,
  },
  {
    title: 'Get membership approved',
    description: 'The loan processor reviews your land paper and confirms membership.',
    icon: FileCheck,
  },
  {
    title: 'Verify share capital',
    description: 'Your loan processor records the required share capital to unlock Loans.',
    icon: Landmark,
  },
  {
    title: 'Apply for a loan',
    description: 'Choose an amount and term, then submit your application.',
    icon: FileText,
  },
  {
    title: 'Get the loan approved',
    description: 'The loan processor reviews your application.',
    icon: FileCheck,
  },
  {
    title: 'Receive your loan',
    description: 'Disbursement starts your repayment schedule.',
    icon: Wallet,
  },
  {
    title: 'Repay in installments',
    description: 'The fixed interest rate stays the same for your loan.',
    icon: HandCoins,
  },
];

const WORKFLOWS = [
  { id: 'shop', title: 'Shop & pickup', steps: SHOP_STEPS },
  { id: 'loans', title: 'Member loans', steps: LOAN_STEPS },
];

const SCENES = WORKFLOWS.flatMap((workflow) =>
  workflow.steps.map((step, index) => ({ workflow, step, index })),
);

export function AuthWorkflowPreview() {
  const [sceneIndex, setSceneIndex] = useState(0);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    const updatePlayback = () => {
      window.clearInterval(timer);
      if (!preference.matches) {
        timer = window.setInterval(
          () => setSceneIndex((current) => (current + 1) % SCENES.length),
          4300,
        );
      }
    };
    updatePlayback();
    preference.addEventListener('change', updatePlayback);
    return () => {
      preference.removeEventListener('change', updatePlayback);
      window.clearInterval(timer);
    };
  }, []);

  const { workflow, step, index } = SCENES[sceneIndex];
  const Icon = step.icon;

  return (
    <div className="auth-workflow pointer-events-none relative isolate select-none overflow-hidden rounded-xl border border-white/15 sm:col-span-5 lg:col-span-12">
      <div className="sr-only">
        {WORKFLOWS.map((flow) => (
          <div key={flow.id}>
            <h2>{flow.title}</h2>
            <ol>
              {flow.steps.map(({ title, description }) => (
                <li key={title}>{title}. {description}</li>
              ))}
            </ol>
          </div>
        ))}
      </div>

      <div
        aria-hidden="true"
        data-workflow={workflow.id}
        className="auth-workflow-stage grid min-h-44 grid-rows-[auto_1fr_auto] gap-2 p-3.5 motion-reduce:hidden sm:min-h-48 lg:min-h-56 lg:p-6 xl:min-h-64"
      >
        <div className="flex items-baseline justify-between gap-2 text-[11px] font-semibold lg:text-xs">
          <span className="auth-workflow-label">{workflow.title}</span>
          <span className="shrink-0 tabular-nums text-white/75">{index + 1} / {workflow.steps.length}</span>
        </div>

        <div key={sceneIndex} className="auth-workflow-scene grid grid-cols-[minmax(0,1fr)_28%] items-center gap-2 lg:gap-5">
          <div>
            <p className="font-display text-base font-bold leading-tight text-white lg:text-2xl">{step.title}</p>
            <p className="mt-1.5 max-w-64 text-xs leading-snug text-emerald-50/90 lg:text-sm">{step.description}</p>
          </div>
          <div className="auth-workflow-art mx-auto w-full max-w-28">
            <div className="auth-workflow-tile">
              <Icon className="h-[56%] w-[56%]" strokeWidth={1.8} />
            </div>
          </div>
        </div>

        <div className="flex gap-1">
          {workflow.steps.map(({ title }, stepIndex) => (
            <span key={title} data-current={stepIndex === index} className="auth-workflow-segment" />
          ))}
        </div>
      </div>

      <div aria-hidden="true" className="hidden min-h-44 content-center gap-3 bg-[#0A392B] p-3.5 motion-reduce:grid sm:min-h-48 lg:min-h-56 lg:p-6 xl:min-h-64">
        <div className="flex items-start gap-2.5">
          <ShoppingBasket className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <div>
            <p className="text-sm font-semibold text-white">Shop & pickup</p>
            <p className="text-xs leading-snug text-emerald-50/90">Pre-order online, show your barcode, pay at the cashier.</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <HandCoins className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />
          <div>
            <p className="text-sm font-semibold text-white">Member loans</p>
            <p className="text-xs leading-snug text-emerald-50/90">Verify membership and share capital, apply, then repay at a fixed rate.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
