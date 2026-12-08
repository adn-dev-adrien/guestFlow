/**
 * A bedroom's heating (specs/guest-app/guest-app-heating-control.md rules 6-9, 16-18, §6): a dark header with the
 * room's temperature over its last 10 hours, the « Chauffage » switch, and — while on — the setpoint. Everything shown
 * is the server's (`room.heating`): the state, its words, the setpoint, the curve already scaled. The 1 s debounce and
 * the field's refusals are UX only: the server applies the same ones.
 */
import { useCallback, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import AppBar from '../components/AppBar';
import Banner from '../components/Banner';
import CurveChart from '../components/CurveChart';
import ErrorAlert from '../components/ErrorAlert';
import Icon from '../components/Icon';
import SetpointStepper from '../components/SetpointStepper';
import Skeleton from '../components/Skeleton';
import Switch from '../components/Switch';
import { useHeatingCommand } from '../hooks/useHeatingCommand';
import { useHome } from '../hooks/useHome';
import { useOnline } from '../hooks/useOnline';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';

export function RoomHeader({ room, data, online, t }) {
  const { heating } = room;
  const { curve } = heating;
  const [inspected, setInspected] = useState(null);
  const reading = curve && inspected !== null ? curve.readings[inspected] : null;
  const live = online && data.live;
  let eyebrow = t('smartHome.offlineShort');
  if (online) eyebrow = live && heating.at ? `${t('smartHome.live')} · ${heating.at}` : `${t('smartHome.lastReading')}${data.updated ? ` · ${data.updated}` : ''}`;
  const facts = [
    curve ? t('smartHome.minMax', { min: curve.min, max: curve.max }) : null,
    room.humidity ? t('smartHome.humidity', { v: room.humidity }) : null,
  ].filter(Boolean);
  const read = reading && reading.ago ? [reading.ago] : facts;
  return (
    <div className="hr-head">
      {curve ? (
        <CurveChart
          series={[{ id: 'temperature', points: curve.points }]}
          levels={curve.setpointY !== null ? [{ y: curve.setpointY, label: curve.setpointLabel }] : []}
          ticks={curve.ticks}
          label={t('heating.curve')}
          onInspect={setInspected}
        />
      ) : null}
      <div className="hr-in">
        <p className="eb">
          {reading ? reading.at : <><span className={`live-dot${live ? '' : ' muted'}`} aria-hidden="true" />{eyebrow}</>}
        </p>
        <p className="sh-big">
          {reading ? <>{reading.value.replace(/°$/, '')}<span>°</span></> : null}
          {!reading && room.temperature !== null ? <>{room.temperature}<span>°</span></> : null}
          {!reading && room.temperature === null ? <span className="na">{t('smartHome.unavailable')}</span> : null}
        </p>
        {read.length ? <p className="hr-facts">{read.join(' · ')}</p> : null}
      </div>
      <p className="sr-only" aria-live="polite">{reading ? `${reading.at}, ${reading.value}` : ''}</p>
      {curve ? (
        <div className="hr-axis">
          <span>{t('heating.ago10')}</span>
          <span>{t('smartHome.now')}</span>
        </div>
      ) : null}
    </div>
  );
}

export default function HeatingRoomPage() {
  const t = useT();
  const { roomId } = useParams();
  const { lang } = useSession();
  const online = useOnline();
  const home = useHome(lang);
  const settle = useCallback(() => home.reload(), [home.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = useHeatingCommand({ roomId, onSettled: settle });
  // Rule 20 — while a setpoint waits for its pause, no switch order can travel with it.
  const [waiting, setWaiting] = useState(false);
  const data = home.data;

  if (data) {
    const rooms = data.blocks.find((b) => b.kind === 'rooms');
    const room = rooms && rooms.items.find((r) => r.id === roomId);
    // Rule 18 — a room that stops being pilotable (departure, a refusal of the house) sends the guest back.
    if (!room || !room.heating) return <Navigate to="/domotique" replace />;
    const { heating } = room;
    const busy = order.pending !== null;
    const locked = !online || !heating.editable;
    const shownOn = order.pending === 'switch' ? order.wantOn : heating.on;
    let line = heating.statusLine;
    if (order.pending === 'switch') line = order.wantOn ? t('smartHome.switchingOn') : t('smartHome.switchingOff');
    if (order.failed === 'switch') line = order.error || t('smartHome.noAnswer');
    let message = '';
    if (order.pending === 'setpoint') message = t('heating.sending');
    else if (order.failed === 'setpoint') message = order.error || t('smartHome.noAnswer');
    else if (order.done === 'setpoint') message = t('heating.setpointSet', { v: heating.setpoint });
    return (
      <div className="scroll enter smart-home heating-room">
        <AppBar title={room.label} back="/domotique" />
        <RoomHeader room={room} data={data} online={online} t={t} />
        <div className="pad hr-body">
          {!online ? <Banner tone="mut" icon="wifiOff">{t('heating.offline')}</Banner> : null}
          <div className="sh-lights">
            <div className="light">
              <span className={`bulb${heating.state === 'heat' ? ' heat' : (heating.on ? ' on' : '')}`}><Icon name="radiator" /></span>
              <span className="tx">
                <b>{t('heating.title')}</b>
                <span className={order.failed === 'switch' ? 'err' : ''} aria-live="polite">{line}</span>
              </span>
              <Switch
                checked={Boolean(shownOn)}
                label={t('heating.title')}
                busy={order.pending === 'switch'}
                disabled={locked || order.pending === 'setpoint' || waiting}
                onPress={() => order.setOn(!heating.on)}
              />
            </div>
          </div>
          {heating.on ? (
            <section className="sh-card hr-set" aria-labelledby="hr-set">
              <h2 id="hr-set">{t('heating.setpointCard')}</h2>
              <SetpointStepper
                key={order.failed === 'setpoint' ? 'failed' : 'ok'}
                value={heating.setpointValue}
                min={heating.min}
                max={heating.max}
                step={heating.step}
                disabled={locked || busy}
                onChange={order.setSetpoint}
                onWaiting={setWaiting}
                texts={{
                  minus: t('heating.minus'),
                  plus: t('heating.plus'),
                  edit: t('heating.edit'),
                  field: t('heating.field'),
                  notNumber: t('heating.notNumber'),
                  outOfRange: t('heating.outOfRange', { min: heating.min, max: heating.max }),
                  offStep: t('heating.offStep'),
                }}
              />
              <p className={`stp-msg${order.failed === 'setpoint' ? ' err' : ''}${order.done === 'setpoint' ? ' ok' : ''}`} role="status">{message}</p>
            </section>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="scroll enter smart-home heating-room">
      <AppBar title={t('heating.title')} back="/domotique" />
      {home.error ? <div className="pad"><ErrorAlert error={home.error} onRetry={home.reload} /></div> : <div className="pad"><Skeleton lines={6} label={t('common.loading')} /></div>}
    </div>
  );
}
