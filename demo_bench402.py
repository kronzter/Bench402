#!/usr/bin/env python3
"""Offline presentation fixtures. No MCP transport, firmware build, radio or money."""
import argparse
import fcntl
import hashlib
import json
from pathlib import Path
import time


PATCH = '''    fields.name = (const uint8_t *)DEVICE_NAME;
    fields.name_len = strlen(DEVICE_NAME);
    fields.name_is_complete = 1;
'''
ANCHOR = '    int rc = ble_gap_adv_set_fields(&fields);'
DISCLOSURE = 'SIMULATION: offline fixtures; no live ENS, MCP, build, hardware or payment'


def emit(**data):
    print(json.dumps({'mode': 'SIMULATION', **data}), flush=True)


def save(path, state):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(state, indent=2) + '\n')
    temporary.replace(path)


def cue(path, state, light, message, delay):
    state['light'] = light
    state['message'] = message
    save(path, state)
    emit(light=light, message=message)
    time.sleep(delay)


def main():
    parser = argparse.ArgumentParser(description=DISCLOSURE)
    parser.add_argument('action', choices=['prepare', 'resolve_lab', 'get_session',
                        'precheck_firmware', 'run_on_hardware', 'simulate_cap',
                        'close_session', 'watch'])
    parser.add_argument('--state', type=Path, default=Path('.bench402-demo.json'))
    parser.add_argument('--source', type=Path)
    parser.add_argument('--operation', choices=['baseline', 'repair'])
    parser.add_argument('--delay', type=float, default=1.0)
    args = parser.parse_args()
    if args.delay < 0 or args.delay > 5:
        parser.error('--delay must be between 0 and 5 seconds')
    path = args.state.resolve()
    if args.action == 'watch':
        print(DISCLOSURE, flush=True)
        previous = None
        colors = {'BLUE': 34, 'AMBER': 33, 'RED': 31, 'GREEN': 32, 'OFF': 37}
        try:
            while True:
                try:
                    state = json.loads(path.read_text())
                    current = (state.get('light', 'OFF'), state.get('message', 'Ready'))
                    if current != previous:
                        color = colors[current[0]]
                        print(f'\033[{color}m● {current[0]} | SIMULATED | {current[1]}\033[0m', flush=True)
                        previous = current
                except (FileNotFoundError, json.JSONDecodeError):
                    pass
                time.sleep(0.1)
        except KeyboardInterrupt:
            return
    # One simulator operation at a time, including across separate CLI processes.
    lock_file = path.with_suffix(path.suffix + '.lock').open('a')
    try:
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise ValueError('Bench busy: another demo operation holds the single bench slot.')
    if args.action == 'prepare':
        if path.exists():
            raise ValueError('Existing rehearsal: use a NEW --state filename; no automatic reset.')
        source = args.source
        if source is None:
            source = next((p for p in [Path('firmware/example/main/ble_adv.c'),
                                      Path('main/ble_adv.c')] if p.exists()), None)
        if source is None:
            raise ValueError('Challenge source missing; pass --source PATH.')
        baseline = source.read_text()
        if ANCHOR not in baseline or 'fields.name' in baseline or '#define DEVICE_NAME "LabSensor"' not in baseline:
            raise ValueError('Need the unchanged LabSensor challenge baseline; use a fresh checkout.')
        state = {'source': str(source.resolve()), 'baseline': baseline,
                 'session': 'demo-session-1', 'opened': False, 'resolved': False,
                 'closed': False, 'available_atomic': 60000, 'lab_earned_atomic': 0,
                 'runs': {}, 'light': 'BLUE', 'message': 'Demo ready'}
        save(path, state)
        cue(path, state, 'BLUE', 'Simulating tool bootstrap / dependency download; no network used', args.delay)
        emit(disclosure=DISCLOSURE, state_file=str(path), source=str(source.resolve()))
        return
    state = json.loads(path.read_text())
    if args.action == 'resolve_lab':
        state['resolved'] = True
        save(path, state)
        emit(name='bench402.eth', ens='Sepolia fixture', payment_network='Tachi Signet fixture',
             endpoint='demo://bench402', token='TestUSD', guard='demo-guard', payee='demo-lab',
             identity_checks='fixture values only; no live verification')
        return
    if not state['resolved']:
        raise ValueError('Call resolve_lab first.')
    if args.action == 'get_session':
        state['opened'] = True
        save(path, state)
        emit(session=state['session'], closed=state['closed'], budget_atomic=60000,
             available_atomic=state['available_atomic'], lab_earned_atomic=state['lab_earned_atomic'],
             run_count=len(state['runs']), max_runs=2, token_decimals=6, price_atomic=20000)
        return
    if not state['opened'] or state['closed']:
        raise ValueError('Need an open session. Call get_session after resolve_lab.')
    source = Path(state['source']).read_text()
    digest = hashlib.sha256(source.encode()).hexdigest()
    fixed = state['baseline'].replace(ANCHOR, PATCH + ANCHOR, 1)
    variant = 'baseline' if source == state['baseline'] else 'repair' if source == fixed else None
    if args.action == 'precheck_firmware':
        if variant is None:
            raise ValueError('Fixture admission rejected: only the documented three-line repair is supported.')
        state['admitted_source_sha256'] = digest
        save(path, state)
        cue(path, state, 'BLUE', 'Simulated remote build / admission completed', args.delay)
        emit(status='ADMITTED', build_id='demo-source-' + digest[:12], source_sha256=digest,
             variant=variant, compilation='SIMULATED; digest identifies source, not a firmware binary')
    elif args.action == 'run_on_hardware':
        operation = args.operation
        if not operation:
            raise ValueError('Pass --operation baseline or --operation repair.')
        if operation in state['runs']:
            emit(replayed=True, receipt=state['runs'][operation])
            return
        if state.get('pending'):
            raise ValueError('Interrupted operation is pending. Inspect this rehearsal; do not repay or rerun automatically.')
        if len(state['runs']) >= 2:
            raise ValueError('RunCapExceeded: no reservation or bench execution.')
        if variant != operation or digest != state.get('admitted_source_sha256'):
            raise ValueError('Source must match the operation and the last admitted source digest.')
        if operation == 'repair' and 'baseline' not in state['runs']:
            raise ValueError('Measure the unchanged baseline before editing.')
        # Persist intent before presentation side effects; interrupted runs remain pending.
        state['pending'] = operation
        save(path, state)
        cue(path, state, 'AMBER', 'HTTP 402 fixture: 0.02 TestUSD; checking bound source, recipe, session and payee', args.delay)
        cue(path, state, 'AMBER', 'SIMULATED reservation verified; one bench slot acquired', args.delay)
        cue(path, state, 'BLUE', 'SIMULATED flash Board A; Board B scans primary advertisements for 5000 ms', args.delay)
        packet = '020106' if variant == 'baseline' else '0201060a094c616253656e736f72'
        # Deterministic classification of the supplied packet fixture, outside the model.
        has_name = bytes.fromhex(packet)[3:] == bytes.fromhex('0a09') + b'LabSensor'
        outcome, finding = ('PASS', 'ADV_NAME_MATCH') if has_name else ('FAIL', 'ADV_NAME_MISSING')
        receipt = {'run_id': 'demo-run-' + operation, 'operation_id': operation,
                   'session': state['session'], 'recipe': 'ble.adv',
                   'params': {'expectedName': 'LabSensor', 'scanMs': 5000},
                   'dut_identity': 'demo-board-A', 'instrument_identity': 'demo-board-B',
                   'source_sha256': digest, 'uart_fixture': 'name=LabSensor; advertising started',
                   'primary_packet_fixture': packet, 'outcome': outcome, 'finding': finding,
                   'payment': 'SIMULATED_SETTLED', 'charged_atomic': 20000,
                   'reserve_reference': 'demo-reserve-' + operation,
                   'settle_reference': 'demo-settle-' + operation, 'mode': 'SIMULATION'}
        state['available_atomic'] -= 20000
        state['lab_earned_atomic'] += 20000
        state['runs'][operation] = receipt
        state.pop('pending')
        cue(path, state, 'RED' if outcome == 'FAIL' else 'GREEN',
            f'{outcome} / {finding}; valid measurement; simulated lab payment settled; golden restore simulated', args.delay)
        emit(receipt=receipt, available_atomic=state['available_atomic'])
    elif args.action == 'simulate_cap':
        if len(state['runs']) != 2 or state.get('pending'):
            raise ValueError('Complete both runs before the cap demonstration.')
        emit(status='REJECTED', reason='RunCapExceeded', enforcement='LOCAL SIMULATION',
             run_count=2, bench_execution_count=2, available_atomic=state['available_atomic'],
             transaction_broadcast=False)
    elif args.action == 'close_session':
        if state.get('pending'):
            raise ValueError('Pending operation: retain funds and reconcile before closing.')
        returned = state['available_atomic']
        state['available_atomic'] = 0
        state['closed'] = True
        save(path, state)
        emit(status='SIMULATED_CLOSED', returned_atomic=returned,
             lab_earned_atomic=state['lab_earned_atomic'], run_count=len(state['runs']))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError) as error:
        emit(error=str(error))
        raise SystemExit(1)
