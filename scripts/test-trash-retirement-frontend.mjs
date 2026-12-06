import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const React = require('react');
const {create, act} = require('react-test-renderer');
const {MemoryRouter} = require('react-router-dom');
const {createServer} = require('vite');
const ReactDOM = require('react-dom');
const originalPortal = ReactDOM.createPortal;
ReactDOM.createPortal = children => children;
globalThis.document = {body:{style:{}}, documentElement:{}, getElementById:()=>null, addEventListener(){}, removeEventListener(){}};
globalThis.localStorage = {getItem:()=>null, setItem(){}};
globalThis.window = {localStorage, location:{href:'http://localhost'}, addEventListener(){}, removeEventListener(){}};
const previousCwd = process.cwd();
process.chdir(fileURLToPath(new URL('../frontend/', import.meta.url)));
const server = await createServer({envFile:false, server:{middlewareMode:true, hmr:false}, appType:'custom'});
let mounted;
const text = node => typeof node === 'string' ? node : (node?.children || []).map(text).join('');

try {
  const {LanguageProvider} = await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
  const {default:ShipmentTrashDialog} = await server.ssrLoadModule('/src/pages/BL/ShipmentTrashDialog.jsx');
  const {JourneyLifecycle} = await server.ssrLoadModule('/src/pages/Shipments/Journeys.jsx');
  const {default:api} = await server.ssrLoadModule('/src/api/client.js');
  // Fail closed: these tests use only in-memory fixtures, never HTTP or a database.
  api.defaults.adapter = async () => { throw Error('Live requests are forbidden in trash retirement tests'); };
  const summary = {documents:2, containers:3, packingLists:4, driverBons:5, invoices:6, charges:7, payments:8, approvals:91};
  const billContext = {version:17, billNumber:'BL-RETIREMENT', canDelete:true, canRestore:true, blockers:[], summary};
  const journeyContext = {version:23, billCount:1, containerCount:3, documentCount:2, canDelete:true, canRestore:true, blockers:[], restoreConflicts:[], summary};
  let reads, writes, archived, closed, saved;
  const setup = context => {
    reads = []; writes = []; archived = []; closed = []; saved = [];
    api.get = async url => {
      assert(['/bl-register/b-retirement/deletion-context', '/journeys/j-retirement/lifecycle'].includes(url), 'Unexpected read: ' + url);
      reads.push(url);
      return {data:structuredClone(context)};
    };
    for (const method of ['post','delete','put','patch']) api[method] = async (url, body) => {
      writes.push({method, url, body:structuredClone(body)});
      return {data:{id:'fixture-result', version:context.version + 1}};
    };
  };
  const mount = async (Component, language, props) => {
    if (mounted) await act(async () => mounted.unmount());
    await act(async () => {
      mounted = create(React.createElement(LanguageProvider, {initialLanguage:language},
        React.createElement(MemoryRouter, {future:{v7_startTransition:true, v7_relativeSplatPath:true}}, React.createElement(Component, props))));
    });
  };
  const button = label => {
    const found = mounted.root.findAllByType('button').find(node => text(node).trim() === label);
    assert(found, 'Missing button: ' + label);
    return found;
  };
  const click = async label => {
    assert(!button(label).props.disabled, 'Disabled button: ' + label);
    await act(async () => button(label).props.onClick());
  };
  const confirm = async () => {
    const checkbox = mounted.root.findAllByType('input').find(node => node.props.type === 'checkbox');
    assert(checkbox && !checkbox.props.disabled, 'Confirmation is available');
    await act(async () => checkbox.props.onChange({target:{checked:true}}));
  };
  const setReason = async value => act(async () => mounted.root.findByType('textarea').props.onChange({target:{value}}));
  const callbacks = () => ({onClose:()=>closed.push(true), onDone:value=>saved.push(value), onSaved:value=>saved.push(value), onArchive:value=>archived.push(value)});
  const absentApproval = () => {
    assert(!/pengajuan direktur|director|approval|persetujuan|91/i.test(text(mounted.toJSON())), 'Retired director approval count must not render, even when returned by an old summary');
  };

  for (const language of ['id','en']) {
    const remove = language === 'id' ? 'Pindahkan ke Sampah' : 'Move to trash';
    const archive = language === 'id' ? 'Arsipkan' : 'Archive';
    setup(billContext);
    await mount(ShipmentTrashDialog, language, {row:{id:'b-retirement', version:1}, ...callbacks()});
    assert.deepEqual(reads, ['/bl-register/b-retirement/deletion-context']);
    absentApproval();
    assert.deepEqual(writes, [], 'Opening the dialog never writes');
    const dependencyCards = mounted.root.findByProps({'data-trash-dependencies':true}).findAllByType('div');
    assert.equal(dependencyCards.length, 7, 'Only retained operational and financial counts remain');
    assert(dependencyCards.some(card => text(card.findByType('dt')) === 'Bonrate' && text(card.findByType('dd')) === '5'), 'Use the compatible Bonrate label without obsolete driver-wage terminology');
    for (const [key, label] of [['invoices','Invoice'], ['charges',language === 'id' ? 'Biaya / pendapatan' : 'Costs / revenue'], ['payments','Pembayaran']]) {
      const card = dependencyCards.find(card => text(card.findByType('dt')) === label);
      assert(card, key + ' label remains');
      assert.equal(text(card.findByType('dd')), String(summary[key]), key + ' count remains');
    }
    assert(button(remove).props.disabled, 'Delete needs reason and confirmation despite canDelete');
    assert(!mounted.root.findAllByType('button').some(node => text(node) === archive), 'Eligible delete is not routed through archive');
    await setReason('   ');
    assert(button(remove).props.disabled, 'Whitespace is not a reason');
    await setReason('  Duplicate fixture  ');
    assert(button(remove).props.disabled, 'Reason alone is not consent');
    await confirm();
    assert.equal(button(remove).props.disabled, false, 'Recorded charges and obsolete summary approvals do not override canDelete');
    assert.deepEqual(writes, [], 'Consent without final action never writes');
    await click(remove);
    assert.deepEqual(writes, [{method:'delete', url:'/bl-register/b-retirement', body:{data:{version:17, confirmed:true, reason:'Duplicate fixture'}}}]);
    assert.deepEqual(archived, [], 'Deletion never invokes archive callback');
    assert.equal(closed.length, 1); assert.deepEqual(saved, [{id:'fixture-result', version:18}]);

    for (const [code, message] of [['INVOICED','Invoice is linked'], ['PAYMENT','Payment is linked']]) {
      setup({...billContext, canDelete:false, blockers:[{code, message, count:1}]});
      await mount(ShipmentTrashDialog, language, {row:{id:'b-retirement', version:1}, ...callbacks()});
      absentApproval();
      assert(button(remove).props.disabled, code + ' blocker disables deletion');
      assert(text(mounted.toJSON()).includes(message), code + ' blocker stays visible');
      assert.equal(mounted.root.findAllByType('textarea').length, 0);
      assert.deepEqual(writes, []);
      await click(archive);
      assert.deepEqual(archived, [{id:'b-retirement', version:17}], 'Ordinary optional archive keeps current version');
      assert.deepEqual(writes, [], 'Optional archive callback is separate from delete');
    }

    setup(billContext);
    await mount(ShipmentTrashDialog, language, {row:{id:'b-retirement'}, restore:true, ...callbacks()});
    absentApproval();
    const restoreBill = language === 'id' ? 'Pulihkan pengiriman' : 'Restore shipment';
    assert(button(restoreBill).props.disabled);
    assert.equal(mounted.root.findAllByType('textarea').length, 0, 'Restore does not require deletion reason');
    await confirm(); await click(restoreBill);
    assert.deepEqual(writes, [{method:'post', url:'/bl-register/b-retirement/restore', body:{version:17, confirmed:true}}]);
    assert.equal(closed.length, 1); assert.equal(saved.length, 1); assert.deepEqual(archived, []);
    setup({...billContext, canRestore:false});
    await mount(ShipmentTrashDialog, language, {row:{id:'b-retirement'}, restore:true, ...callbacks()});
    assert(button(restoreBill).props.disabled, 'Restore eligibility remains authoritative');
    assert.deepEqual(writes, []);

    setup(journeyContext);
    await mount(JourneyLifecycle, language, {row:{id:'j-retirement', label:'SHIP FIXTURE', archived:false}, action:'delete', ...callbacks()});
    absentApproval();
    assert.deepEqual(reads, ['/journeys/j-retirement/lifecycle']);
    assert(button(remove).props.disabled);
    await setReason('Duplicate fixture');
    assert(button(remove).props.disabled);
    await confirm();
    assert.equal(button(remove).props.disabled, false, 'Journey trusts current canDelete with recorded charges');
    assert.deepEqual(writes, []);
    await click(remove);
    assert.deepEqual(writes, [{method:'delete', url:'/journeys/j-retirement', body:{data:{version:23, confirmed:true, reason:'Duplicate fixture', archived:true}}}], 'Preserve exact current journey delete contract without archive POST');
    assert.equal(closed.length, 1); assert.equal(saved.length, 1);
    for (const [message, english] of [['Pengiriman terkait invoice dan tidak dapat dipindahkan ke Sampah.','Shipment is linked to an invoice and cannot be moved to trash.'],['Pengiriman terkait pembayaran dan tidak dapat dipindahkan ke Sampah.','Shipment is linked to a payment and cannot be moved to trash.']]) {
      setup({...journeyContext, canDelete:false, blockers:[{billNumber:'BL-RETIREMENT',message}]});
      await mount(JourneyLifecycle, language, {row:{id:'j-retirement', label:'SHIP FIXTURE'}, action:'delete', ...callbacks()});
      await setReason('Duplicate fixture'); await confirm();
      assert(button(remove).props.disabled, message + ' still disables confirmed journey delete');
      assert(text(mounted.toJSON()).includes('BL-RETIREMENT: '+(language==='en'?english:message)), 'Translate the blocker before prefixing its B/L number'); assert.deepEqual(writes, []);
    }
    setup(journeyContext);
    await mount(JourneyLifecycle, language, {row:{id:'j-retirement', label:'SHIP FIXTURE'}, action:'restore', ...callbacks()});
    const restoreJourney = language === 'id' ? 'Pulihkan' : 'Restore';
    assert(button(restoreJourney).props.disabled); await confirm(); await click(restoreJourney);
    assert.deepEqual(writes, [{method:'post', url:'/journeys/j-retirement/restore', body:{version:23, confirmed:true, reason:'', archived:true}}]);
    setup({...journeyContext, canRestore:false});
    await mount(JourneyLifecycle, language, {row:{id:'j-retirement', label:'SHIP FIXTURE'}, action:'restore', ...callbacks()});
    await confirm(); assert(button(restoreJourney).props.disabled); assert.deepEqual(writes, []);
    setup(journeyContext);
    await mount(JourneyLifecycle, language, {row:{id:'j-retirement', label:'SHIP FIXTURE', archived:false}, action:'archive', ...callbacks()});
    await confirm(); await click(language === 'id' ? 'Simpan' : 'Save');
    assert.deepEqual(writes, [{method:'post', url:'/journeys/j-retirement/archive', body:{version:23, confirmed:true, reason:'', archived:true}}], 'Normal archive feature remains independent and unchanged');
    console.log('PASS ' + language + ': actual B/L and journey trash dialogs retire approval counts; preserve finance blockers, confirmed exact delete, restore and optional archive contracts (in-memory fixtures only)');
  }
} finally {
  if (mounted) await act(async () => mounted.unmount());
  await server.close();
  process.chdir(previousCwd);
  ReactDOM.createPortal = originalPortal;
  delete globalThis.window; delete globalThis.document; delete globalThis.localStorage;
}
