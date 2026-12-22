import { useState } from 'react';
import { Gate } from './screens/Gate';
import { Chat } from './screens/Chat';
import type { SessionInitResponse } from './lib/protocol';

interface ActiveSessionState {
  session: SessionInitResponse;
  interests: string[];
  hideIpRelayOnly: boolean;
}

export function App() {
  const [active, setActive] = useState<ActiveSessionState | null>(null);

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
