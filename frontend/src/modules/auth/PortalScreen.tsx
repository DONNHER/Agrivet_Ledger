import { ArrowRight, Briefcase, ShieldCheck, ShoppingBag, Store } from 'lucide-react';
import { AuthShowcasePanel } from './AuthShowcasePanel';

export type PortalRoute = '/admin-login' | '/manager' | '/online-shop' | '/cashier' | '/branch-manager';

interface Portal {
  route: PortalRoute;
  label: string;
  description: string;
  icon: typeof ShieldCheck;
}

const ADMIN_PORTAL: Portal = {
  route: '/admin-login',
  label: 'Admin Login',
  description: 'System administration, approvals, inventory & loan governance',
  icon: ShieldCheck,
};

const BRANCH_MANAGER_PORTAL: Portal = {
  route: '/branch-manager',
  label: 'Branch Manager',
  description: 'Create and view cashier accounts for your branch.',
  icon: Store,
};

const WEB_PORTALS: Portal[] = [
  ADMIN_PORTAL,
  BRANCH_MANAGER_PORTAL,
  {
    route: '/manager',
    label: 'Loan Processor',
    description: 'Approvals, inventory, loan underwriting & reports',
    icon: Briefcase,
  },
  {
    route: '/online-shop',
    label: 'Online Shop',
    description: 'Member & shareholder sign in, registration, orders & loans',
    icon: ShoppingBag,
  },
];

const DESKTOP_PORTALS: Portal[] = [
  BRANCH_MANAGER_PORTAL,
  {
    route: '/cashier',
    label: 'Cashier POS',
    description: 'Scan products, complete checkout, and handle pickups.',
    icon: Store,
  },
  {
    ...ADMIN_PORTAL,
    label: 'Admin',
  },
];

export function PortalScreen({ onSelectPortal, desktop = false }: {
  onSelectPortal: (route: PortalRoute) => void;
  desktop?: boolean;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9F8] text-[#0F172A] lg:grid lg:grid-cols-12">
      <AuthShowcasePanel />

      <main className="flex flex-1 flex-col justify-center px-5 py-8 sm:px-8 sm:py-10 lg:col-span-6 lg:px-10 xl:px-14">
        <div className="mx-auto w-full max-w-xl space-y-6 lg:max-w-md">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0F172A]">
              Choose your portal
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              Select a workspace portal to continue to sign in.
            </p>
          </div>

          <div className="space-y-3">
            {(desktop ? DESKTOP_PORTALS : WEB_PORTALS).map(({ route, label, description, icon: Icon }) => (
              <button
                key={route}
                type="button"
                onClick={() => onSelectPortal(route)}
                className="group flex w-full items-center justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white px-4 py-3.5 text-left transition-all hover:border-[#15803D] hover:bg-[#F0FDF4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D] sm:gap-4 sm:px-5 sm:py-4"
              >
                <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#15803D] transition-colors group-hover:bg-[#15803D] group-hover:text-white sm:h-11 sm:w-11">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-base font-semibold text-[#0F172A]">
                      {label}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">{description}</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#64748B] transition-transform group-hover:translate-x-0.5 group-hover:text-[#15803D]" />
              </button>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
