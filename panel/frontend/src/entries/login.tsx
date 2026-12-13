import { createRoot } from 'react-dom/client';
import { message } from 'antd';
import '@/styles/infinix.css';
import '@/styles/shadcn.css';

import { setupHttp } from '@/api/http-init';
import { applyDocumentTitle } from '@/utils';
import { readyI18n } from '@/i18n/react';
import { AntdRootConfig } from '@/i18n/AntdRootConfig';
import { DirectionRoot } from '@/components/shadcn/DirectionRoot';
import { ThemeProvider } from '@/hooks/useTheme';
import { QueryProvider } from '@/api/QueryProvider';
import LoginPage from '@/pages/login/LoginPage';

setupHttp();
applyDocumentTitle();

const messageContainer = document.getElementById('message');
if (messageContainer) {
  message.config({ getContainer: () => messageContainer });
}

readyI18n().then(() => {
  const root = document.getElementById('app');
  if (root) {
    createRoot(root).render(
      <AntdRootConfig>
        <ThemeProvider>
          <QueryProvider>
            <DirectionRoot>
              <LoginPage />
            </DirectionRoot>
          </QueryProvider>
        </ThemeProvider>
      </AntdRootConfig>,
    );
  }
});
