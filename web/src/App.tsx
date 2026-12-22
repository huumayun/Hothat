import { useEffect, useState } from 'react';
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

  useEffect(() => {
    try {
      if (active) {
        window.sessionStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(active));
      } else {
        window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors in private mode
    }
  }, [active]);

  if (!active) {
    return (
      <Gate
        onSessionVerified={(session, interests, hideIpRelayOnly) =>
          setActive({ session, interests, hideIpRelayOnly })
        }
      />
    );
  }

  return (
    <Chat
      session={active.session}
      interests={active.interests}
      hideIpRelayOnly={active.hideIpRelayOnly}
      onExitToGate={() => setActive(null)}
    />
  );
}

export default App;
