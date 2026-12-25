import { ConfirmProvider } from '@/components/confirm-provider';
import { useEffect } from 'react';
import { Toaster, toast } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RichTextEditor } from '@/components/Editor/RichTextEditor';
import { useSEO } from '@/hooks/useSEO';
import { siteConfig } from '@/lib/siteConfig';

import { pageMetadata } from '@/lib/siteMetadata';
import { useLocale } from '@/hooks/useLocale';

const Index = () => {
  const { locale } = useLocale();
  useSEO({ ...pageMetadata('/', siteConfig.siteUrl, siteConfig.siteName), language: locale });

  // A previous confirmation must not sit over the next picker or sheet.
  // Leave warnings, failures and pending downloads in place.
  useEffect(() => {
    const clearSuccess = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest('button, [role="menuitem"]')) return;
      for (const item of toast.getToasts()) {
        if ('type' in item && item.type === 'success') toast.dismiss(item.id);
      }
    };
    document.addEventListener('click', clearSuccess, true);
    return () => document.removeEventListener('click', clearSuccess, true);
  }, []);

  return (
    <ConfirmProvider>
      <TooltipProvider>
        {/* Keep toasts clear of the docked phone toolbar and software keyboard. */}
        <Toaster
          offset={{
            bottom: 'calc(var(--keyboard-inset, 0px) + var(--bottom-chrome-height, 0px) + 24px)',
          }}
          mobileOffset={{
            bottom: 'calc(var(--keyboard-inset, 0px) + var(--bottom-chrome-height, 0px) + 12px)',
          }}
        />
        <RichTextEditor />
      </TooltipProvider>
    </ConfirmProvider>
  );
};

export default Index;
