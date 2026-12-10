import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { BulkImportStepItem } from '../lib/catalogImport';

interface BulkImportStepperProps {
  steps: BulkImportStepItem[];
  isBusy?: boolean;
}

export function BulkImportStepper({ steps, isBusy = false }: BulkImportStepperProps) {
  return (
    <nav
      aria-label="Bulk import progress"
      className="px-6 py-3 border-b border-white/10 bg-[#0D1015]/85 shrink-0"
    >
      <ol role="list" className="grid grid-cols-5 gap-2 items-start">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const showSpinner =
            isBusy && step.status === 'active' && (step.id === 'upload' || step.id === 'execute');

          const circleClass =
            step.status === 'completed'
              ? 'bg-sage-500/20 border-sage-400/60 text-sage-300'
              : step.status === 'active'
                ? 'bg-amber-500/20 border-amber-400 text-amber-300 ring-2 ring-amber-400/20'
                : step.status === 'error'
                  ? 'bg-red-500/20 border-red-400/70 text-red-300 ring-2 ring-red-400/20'
                  : 'bg-white/[0.04] border-white/10 text-[#64748B]';

          const labelClass =
            step.status === 'completed'
              ? 'text-sage-300'
              : step.status === 'active'
                ? 'text-[#F1F5F9]'
                : step.status === 'error'
                  ? 'text-red-300'
                  : 'text-[#64748B]';

          const detailClass =
            step.status === 'error'
              ? 'text-red-300/80'
              : step.status === 'active'
                ? 'text-amber-300/90'
                : step.status === 'completed'
                  ? 'text-[#94A3B8]'
                  : 'text-[#64748B]';

          const connectorClass =
            step.status === 'completed'
              ? 'bg-sage-400/60'
              : step.status === 'error'
                ? 'bg-red-400/50'
                : step.status === 'active'
                  ? 'bg-amber-400/40'
                  : 'bg-white/10';

          return (
            <li
              key={step.id}
              data-step-id={step.id}
              data-step-status={step.status}
              aria-current={step.status === 'active' ? 'step' : undefined}
              className="relative flex flex-col min-w-0"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 text-[11px] font-mono font-semibold tabular-nums transition-colors duration-150 ${circleClass}`}
                  aria-hidden="true"
                >
                  {step.status === 'completed' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : step.status === 'error' ? (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  ) : showSpinner ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    step.stepNumber
                  )}
                </div>

                {!isLast && (
                  <div
                    aria-hidden="true"
                    className={`h-px flex-1 transition-colors duration-150 ${connectorClass}`}
                  />
                )}
              </div>

              <div className="mt-1.5 pr-1 min-w-0">
                <p className={`text-[11px] font-semibold truncate ${labelClass}`}>{step.label}</p>
                <p className={`hidden sm:block text-[10px] truncate ${detailClass}`}>
                  {step.detail}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
