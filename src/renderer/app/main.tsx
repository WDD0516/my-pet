/**
 * 原生应用双窗 SPA 入口：按 Hash 路由渲染独立「聊天窗」（#/chat）或「设置窗」（#/settings）。
 * @module my-pet/renderer/app/main
 */
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatWindow } from './chat/ChatWindow.tsx';
import { SettingsWindow } from './settings/SettingsWindow.tsx';

function routeOf(hash: string): 'chat' | 'settings' {
  return hash.startsWith('#/chat') ? 'chat' : 'settings';
}

function App(): React.ReactElement {
  const [route, setRoute] = useState<'chat' | 'settings'>(() => routeOf(window.location.hash));

  useEffect(() => {
    const onHashChange = () => setRoute(routeOf(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return route === 'chat' ? <ChatWindow /> : <SettingsWindow />;
}

const host = document.getElementById('root');
if (host) {
  createRoot(host).render(<App />);
}
