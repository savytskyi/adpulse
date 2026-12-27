import { createContext, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { DateRangeValue } from '../lib/dateRanges';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';

export interface TopNavDateRangeControl {
  timezone?: string;
  disabled?: boolean;
  id: string;
  label?: string;
  onApply: (value: DateRangeValue) => void;
  value: DateRangeValue;
}

export interface TopNavAudienceCalculationControl {
  disabled?: boolean;
  id: string;
  onChange: (value: AudienceCalculationMode) => void;
  value: AudienceCalculationMode;
}

export interface TopNavReportFilterOption {
  description?: string;
  groupValue?: string;
  groupLabel?: string;
  label: string;
  value: string;
}

export interface TopNavReportAccountFilterControl {
  adAccountOptions: TopNavReportFilterOption[];
  adAccountScopeValues?: string[];
  adAccountValues: string[];
  audienceSourceOptions: TopNavReportFilterOption[];
  audienceSourceScopeValues?: string[];
  audienceSourceValues: string[];
  disabled?: boolean;
  id: string;
  onAdAccountChange: (values: string[]) => void;
  onAudienceSourceChange: (values: string[]) => void;
  onPaymentProviderChange: (values: string[]) => void;
  paymentProviderOptions: TopNavReportFilterOption[];
  paymentProviderValues: string[];
}

export interface TopNavActionControl {
  disabled?: boolean;
  id: string;
  label: string;
  onClick: () => void;
}

interface TopNavContextValue {
  actionControl: TopNavActionControl | null;
  audienceCalculationControl: TopNavAudienceCalculationControl | null;
  dateRangeControl: TopNavDateRangeControl | null;
  reportAccountFilterControl: TopNavReportAccountFilterControl | null;
  setActionControl: Dispatch<SetStateAction<TopNavActionControl | null>>;
  setAudienceCalculationControl: Dispatch<SetStateAction<TopNavAudienceCalculationControl | null>>;
  setDateRangeControl: Dispatch<SetStateAction<TopNavDateRangeControl | null>>;
  setReportAccountFilterControl: Dispatch<SetStateAction<TopNavReportAccountFilterControl | null>>;
}

const TopNavContext = createContext<TopNavContextValue | null>(null);

export function TopNavProvider({ children }: { children: ReactNode }) {
  const [actionControl, setActionControl] = useState<TopNavActionControl | null>(null);
  const [audienceCalculationControl, setAudienceCalculationControl] = useState<TopNavAudienceCalculationControl | null>(null);
  const [dateRangeControl, setDateRangeControl] = useState<TopNavDateRangeControl | null>(null);
  const [reportAccountFilterControl, setReportAccountFilterControl] = useState<TopNavReportAccountFilterControl | null>(null);
  const value = useMemo(
    () => ({ actionControl, audienceCalculationControl, dateRangeControl, reportAccountFilterControl, setActionControl, setAudienceCalculationControl, setDateRangeControl, setReportAccountFilterControl }),
    [actionControl, audienceCalculationControl, dateRangeControl, reportAccountFilterControl],
  );

  return <TopNavContext.Provider value={value}>{children}</TopNavContext.Provider>;
}

export function useTopNavControls() {
  const context = useContext(TopNavContext);

  if (!context) {
    throw new Error('useTopNavControls must be used within TopNavProvider');
  }

  return context;
}

export function useTopNavActionControl(control: TopNavActionControl | null) {
  const context = useContext(TopNavContext);
  const setActionControl = context?.setActionControl;
  const onClickRef = useRef<TopNavActionControl['onClick'] | null>(control?.onClick ?? null);
  const controlId = control?.id;
  const disabled = Boolean(control?.disabled);
  const label = control?.label;

  useEffect(() => {
    onClickRef.current = control?.onClick ?? null;
  }, [control?.onClick]);

  useEffect(() => {
    if (!setActionControl || !controlId || !label) {
      return;
    }

    setActionControl({
      disabled,
      id: controlId,
      label,
      onClick: () => {
        onClickRef.current?.();
      },
    });

    return () => {
      setActionControl((current) => (current?.id === controlId ? null : current));
    };
  }, [controlId, disabled, label, setActionControl]);
}

export function useTopNavDateRangeControl(control: TopNavDateRangeControl | null) {
  const context = useContext(TopNavContext);
  const setDateRangeControl = context?.setDateRangeControl;
  const onApplyRef = useRef<TopNavDateRangeControl['onApply'] | null>(control?.onApply ?? null);
  const controlId = control?.id;
  const disabled = Boolean(control?.disabled);
  const endDate = control?.value.endDate;
  const label = control?.label;
  const startDate = control?.value.startDate;
  const timezone = control?.timezone;

  useEffect(() => {
    onApplyRef.current = control?.onApply ?? null;
  }, [control?.onApply]);

  useEffect(() => {
    if (!setDateRangeControl || !controlId || startDate === undefined || endDate === undefined) {
      return;
    }

    setDateRangeControl({
      disabled,
      id: controlId,
      label,
      timezone,
      onApply: (nextRange) => {
        void onApplyRef.current?.(nextRange);
      },
      value: { startDate, endDate },
    });

    return () => {
      setDateRangeControl((current) => (current?.id === controlId ? null : current));
    };
  }, [controlId, disabled, endDate, label, setDateRangeControl, startDate, timezone]);
}

export function useTopNavAudienceCalculationControl(control: TopNavAudienceCalculationControl | null) {
  const context = useContext(TopNavContext);
  const setAudienceCalculationControl = context?.setAudienceCalculationControl;
  const onChangeRef = useRef<TopNavAudienceCalculationControl['onChange'] | null>(control?.onChange ?? null);
  const controlId = control?.id;
  const disabled = Boolean(control?.disabled);
  const value = control?.value;

  useEffect(() => {
    onChangeRef.current = control?.onChange ?? null;
  }, [control?.onChange]);

  useEffect(() => {
    if (!setAudienceCalculationControl || !controlId || !value) {
      return;
    }

    setAudienceCalculationControl({
      disabled,
      id: controlId,
      onChange: (nextValue) => {
        void onChangeRef.current?.(nextValue);
      },
      value,
    });

    return () => {
      setAudienceCalculationControl((current) => (current?.id === controlId ? null : current));
    };
  }, [controlId, disabled, setAudienceCalculationControl, value]);
}

// One shared list, because a new one on each render would publish the control again on each render.
const noItems: never[] = [];

export function useTopNavReportAccountFilterControl(control: TopNavReportAccountFilterControl | null) {
  const context = useContext(TopNavContext);
  const setReportAccountFilterControl = context?.setReportAccountFilterControl;
  const onAdAccountChangeRef = useRef<TopNavReportAccountFilterControl['onAdAccountChange'] | null>(control?.onAdAccountChange ?? null);
  const onAudienceSourceChangeRef = useRef<TopNavReportAccountFilterControl['onAudienceSourceChange'] | null>(control?.onAudienceSourceChange ?? null);
  const onPaymentProviderChangeRef = useRef<TopNavReportAccountFilterControl['onPaymentProviderChange'] | null>(control?.onPaymentProviderChange ?? null);
  const controlId = control?.id;
  const disabled = Boolean(control?.disabled);
  const adAccountScopeValues = control?.adAccountScopeValues || noItems;
  const adAccountValues = control?.adAccountValues || noItems;
  const audienceSourceScopeValues = control?.audienceSourceScopeValues || noItems;
  const audienceSourceValues = control?.audienceSourceValues || noItems;
  const paymentProviderValues = control?.paymentProviderValues || noItems;
  const adAccountOptions = control?.adAccountOptions || noItems;
  const audienceSourceOptions = control?.audienceSourceOptions || noItems;
  const paymentProviderOptions = control?.paymentProviderOptions || noItems;

  useEffect(() => {
    onAdAccountChangeRef.current = control?.onAdAccountChange ?? null;
    onAudienceSourceChangeRef.current = control?.onAudienceSourceChange ?? null;
    onPaymentProviderChangeRef.current = control?.onPaymentProviderChange ?? null;
  }, [control?.onAdAccountChange, control?.onAudienceSourceChange, control?.onPaymentProviderChange]);

  useEffect(() => {
    if (!setReportAccountFilterControl || !controlId) {
      return;
    }

    setReportAccountFilterControl({
      adAccountOptions,
      adAccountScopeValues,
      adAccountValues,
      audienceSourceOptions,
      audienceSourceScopeValues,
      audienceSourceValues,
      disabled,
      id: controlId,
      onAdAccountChange: (nextValue) => {
        void onAdAccountChangeRef.current?.(nextValue);
      },
      onAudienceSourceChange: (nextValue) => {
        void onAudienceSourceChangeRef.current?.(nextValue);
      },
      onPaymentProviderChange: (nextValue) => {
        void onPaymentProviderChangeRef.current?.(nextValue);
      },
      paymentProviderOptions,
      paymentProviderValues,
    });

    return () => {
      setReportAccountFilterControl((current) => (current?.id === controlId ? null : current));
    };
  }, [adAccountOptions, adAccountScopeValues, adAccountValues, audienceSourceOptions, audienceSourceScopeValues, audienceSourceValues, controlId, disabled, paymentProviderOptions, paymentProviderValues, setReportAccountFilterControl]);
}
