import type { CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { useLocale } from '@/hooks/useLocale';
import {
  SMART_GRAPHIC_COLOR_SETS,
  SMART_GRAPHIC_STYLES,
  type SmartGraphicColorSet,
  type SmartGraphicStyle,
} from '@/lib/smartGraphic';
import type { TranslationKey } from '@/lib/translations';
import { cn } from '@/lib/utils';
import { solidTone } from './graphicContext';

const COLOR_KEYS: Record<SmartGraphicColorSet, TranslationKey> = {
  theme: 'graphicColorTheme',
  blue: 'graphicColorBlue',
  green: 'graphicColorGreen',
  orange: 'graphicColorOrange',
  purple: 'graphicColorPurple',
  gray: 'graphicColorGray',
};

const STYLE_KEYS: Record<SmartGraphicStyle, TranslationKey> = {
  filled: 'graphicStyleFilled',
  outline: 'graphicStyleOutline',
  subtle: 'graphicStyleSubtle',
  intense: 'graphicStyleIntense',
};

const optionClass = (selected: boolean) =>
  cn(
    'relative flex min-w-0 flex-col items-center gap-1.5 rounded-md border p-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    selected
      ? 'border-selected bg-selected/10 font-medium text-foreground'
      : 'border-border text-muted-foreground hover:border-ring/50 hover:text-foreground',
  );

/** Color set and shape style, each shown with a real sample. */
export function DesignPicker({
  colorSet,
  style,
  onChange,
}: {
  colorSet: SmartGraphicColorSet;
  style: SmartGraphicStyle;
  onChange: (patch: { colorSet?: SmartGraphicColorSet; style?: SmartGraphicStyle }) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="space-y-3">
      <fieldset className="min-w-0 space-y-1.5">
        <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t('graphicColorSet')}</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {SMART_GRAPHIC_COLOR_SETS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === colorSet}
              onClick={() => onChange({ colorSet: item })}
              className={optionClass(item === colorSet)}
            >
              {/* Palette tokens are scoped to graphic canvases, so samples borrow that scope. */}
              <span aria-hidden="true" className="lwrite-graphic-canvas flex h-5 w-full overflow-hidden rounded" data-color={item}>
                {[1, 2, 3, 4].map((step) => (
                  <span key={step} className="flex-1" style={{ backgroundColor: `var(--sg-${step})` }} />
                ))}
              </span>
              <span className="max-w-full wrap-anywhere">{t(COLOR_KEYS[item])}</span>
              {item === colorSet ? <SelectedMark /> : null}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0 space-y-1.5">
        <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t('graphicStyle')}</legend>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {SMART_GRAPHIC_STYLES.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === style}
              onClick={() => onChange({ style: item })}
              className={optionClass(item === style)}
            >
              <span aria-hidden="true" className="lwrite-graphic-canvas flex w-full justify-center p-1" data-color={colorSet}>
                <span className="block h-4 w-full rounded" style={solidTone(item, 0) as CSSProperties} />
              </span>
              <span className="max-w-full wrap-anywhere">{t(STYLE_KEYS[item])}</span>
              {item === style ? <SelectedMark /> : null}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function SelectedMark() {
  return (
    <span className="absolute -end-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-selected text-primary-foreground">
      <Check className="h-2.5 w-2.5" aria-hidden="true" />
    </span>
  );
}
