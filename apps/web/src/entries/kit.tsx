// The parts of the kit, each in every state, for whoever builds a page. The dev server only.
import { useState } from 'react';
import '../styles/home.css';
import { start } from '../ground/start.tsx';
import { Beside, Button, Frame, Row, Sheet } from '../kit/index.ts';
import { NewRequest, Payment, Receipt } from '../kit/workshop/compositions.tsx';
import { Grounds } from '../kit/workshop/grounds.tsx';
import { Parts, Shown } from '../kit/workshop/parts.tsx';

function Kit() {
  const [simulated, setSimulated] = useState(false);
  return (
    <Frame
      home="/"
      navigation={[
        { href: '/new', text: 'New request', current: true },
        { href: '/requests', text: 'Your requests', current: false },
        { href: '/r', text: 'Check a receipt', current: false },
      ]}
      action={<Button href="/new">Request a payment</Button>}
      {...(simulated && { band: 'Simulation. No wallet, no money, no network.' })}
      more={[{ href: '/terms', text: 'Terms of use' }]}
      foot={
        <ul>
          <li>
            <a href="/terms">Terms of use</a>
          </li>
        </ul>
      }
    >
      <h1 className="text-headline">Kit</h1>
      <div className="mt-8 grid items-start gap-6 xl:grid-cols-2" id="new">
        <NewRequest from="no" />
        <NewRequest from="drawn" />
      </div>
      <div className="mt-12 grid items-start gap-6 xl:grid-cols-2" id="pay">
        <Payment from={null} />
        <Payment from={2} />
      </div>
      <div className="mt-12" id="receipt">
        <Receipt />
      </div>
      <div className="mt-12" id="parts">
        <Shown name="Frame, Beside">
          <p className="max-w-text">Around this page. The band of a simulation stands over the head, stays in view and cannot be closed.</p>
          <div>
            <Button kind="outline" onPress={() => setSimulated(!simulated)}>
              {simulated ? 'Without the band' : 'With the band of a simulation'}
            </Button>
          </div>
          <Beside text={<p className="max-w-text">What a page says stands at the left of its sheet. In a narrow window the sheet stands first.</p>}>
            <Sheet level={3} title="A sheet">
              <Row>What a person came for.</Row>
            </Sheet>
          </Beside>
        </Shown>
        <Parts />
        <Grounds />
      </div>
    </Frame>
  );
}

export const tree = <Kit />;
start(tree);
