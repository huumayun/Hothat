import { useState } from 'react';
import { Gate } from './screens/Gate';
import { Chat } from './screens/Chat';
import type { SessionInitResponse } from './lib/protocol';

interface ActiveSessionState {
  session: SessionInitResponse;
  interests: string[];
  hideIpRelayOnly: boolean;
}

const ACTIVE_SESSION_KEY = 'hothat_active_session_v1';

function loadSavedSession(): ActiveSessionState | null {
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveSessionState;
    if (
      !parsed?.session?.sessionToken ||
      !parsed?.session?.clientId ||
      typeof parsed.session.expiresAt !== 'number' ||
      parsed.session.expiresAt <= Date.now()
    ) {
      window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function App() {
  const [active, setActive] = useState<ActiveSessionState | null>(() => loadSavedSession());

  const handleSessionVerified = (
    session: SessionInitResponse,
    interests: string[],
    hideIpRelayOnly: boolean,
  ) => {
    const next: ActiveSessionState = { session, interests, hideIpRelayOnly };
    try {
      window.sessionStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(next));
      if (window.location.hash !== '#chat') {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#chat`);
      }
    } catch {
      // Ignore storage errors in restricted private contexts
    }
    setActive(next);
  };

  const handleExitToGate = () => {
    try {
      window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
      if (window.location.hash === '#chat') {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
    } catch {
      // Ignore storage errors
    }
    setActive(null);
  };

  if (!active) {
    return <Gate onSessionVerified={handleSessionVerified} />;
  }

  return (
    <Chat
      session={active.session}
      interests={active.interests}
      hideIpRelayOnly={active.hideIpRelayOnly}
      onExitToGate={handleExitToGate}
    />
  );
}

export default App;
