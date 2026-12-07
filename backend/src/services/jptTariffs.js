const { fail, money, sum, text, choice, decimal, date, audit, integer } = require('./jpt');
const { randomUUID } = require('node:crypto');
async function save(tx, user, id, body) {
  fail(['ADMIN','SUPER_ADMIN'].includes(user.role), 'Administrator required', 403);
  require('./transportCatalogs').allowed(body, ['code','description','category','cargoType','size','rateType','routeOrigin','routeDestination','vehicleNumber','carrierName','unit','unitPrice','currency','vatIncluded','vatRate','enabled','confirmationRequired','effectiveFrom','effectiveTo','notes','operatingCostTypeId','routeId','ownershipType', ...(id ? ['version'] : [])]);
  const current = id ? await tx.jptTariff.findUnique({where:{id}}) : {};
  fail(current, 'Tariff not found', 404);
  fail(body.category !== 'DRIVER_BON' && current.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
  if(id) {
    fail(typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0, 'Version is required');
    fail(body.version === current.version, 'Tarif berubah. Muat ulang sebelum menyimpan.', 409);
  }
  const data = {...current,...body};
  // Generate identifiers only for new customer service tariffs. Keep legacy/API codes intact.
  if (!id && data.category !== 'OPERATING_COST' && (data.code === undefined || data.code === '')) data.code = 'LAY-' + randomUUID().replaceAll('-', '').toUpperCase();
  // Tax is retired from active pricing. Historical master metadata is immutable.
  const historicalTax = {vatIncluded:id ? current.vatIncluded : false, vatRate:id ? current.vatRate : null};
  for (const key of ['vatIncluded','vatRate']) if (Object.hasOwn(body,key)) {
    const value = body[key] === '' && key === 'vatRate' ? null : body[key];
    fail(value === historicalTax[key] || key === 'vatRate' && value != null && historicalTax[key] != null && String(value) === String(historicalTax[key]), 'Tax fields are retired; historical tax metadata cannot be changed.');
  }
  for (const key of ['enabled','confirmationRequired']) fail(typeof data[key] === 'boolean', `${key} must be true or false`);
  const calendar=value=>require('./registerFields').calendarDate(value instanceof Date?value.toISOString():value);
  const effectiveFrom = date(calendar(data.effectiveFrom),true), effectiveTo = date(calendar(data.effectiveTo),true);
  fail(!effectiveFrom || !effectiveTo || effectiveFrom<=effectiveTo, 'Effective end must follow start');
  const fields = {code:text(data.code,'Code',100).toUpperCase(),description:text(data.description,'Description',240),category:text(data.category,'Category',100),size:data.size == null || data.size === '' ? null : choice(data.size,['20','21','40'],'Size'),rateType:data.rateType == null || data.rateType === '' ? null : choice(data.rateType,data.category==='OPERATING_COST'?['RB','RK','TONASE','RBS']:['RB','RK'],'Rate type'),routeOrigin:text(data.routeOrigin,'Origin route',200,true),routeDestination:text(data.routeDestination,'Destination route',200,true),carrierName:text(data.carrierName,'Carrier',200,true),unit:choice(data.unit,['CONTAINER','BL','RIT','TON','DAY','DOCUMENT','FIXED',...(data.category==='OTHER'?['SAK']:[])],'Unit'),unitPrice:decimal(body.unitPrice === undefined && current.unitPrice != null ? String(current.unitPrice) : body.unitPrice),currency:choice(data.currency,['IDR'],'Currency'),...historicalTax,enabled:data.enabled,confirmationRequired:data.confirmationRequired,effectiveFrom,effectiveTo,notes:text(data.notes,'Notes',3000,true)};
  fields.cargoType = text(data.cargoType, 'Cargo type', 200, true);
  fail(!fields.confirmationRequired || !fields.enabled, 'Unconfirmed tariffs must remain disabled');
  fields.vehicleNumber=text(data.vehicleNumber,'Kendaraan',80,true)?.toUpperCase()||null;
  if(fields.category==='OPERATING_COST'){
    fail(fields.unitPrice.gt(0), 'Harga biaya operasional harus positif.');
    fail(!effectiveTo || effectiveFrom, 'Effective end requires a start date.');
    if (fields.rateType) fail(fields.unit===(fields.rateType==='TONASE'?'TON':'RIT')&&effectiveFrom,'Isi jenis angkutan, satuan RIT/TON yang sesuai, harga positif dan tanggal mulai.');
    fail(data.operatingCostTypeId,'Pilih jenis biaya operasional aktif.');
    // Retired tax fields are already frozen above; historical VAT must not block unrelated edits.
    fail(!data.ownershipType&&!fields.vehicleNumber&&!fields.routeOrigin&&!fields.routeDestination&&!fields.carrierName,'Tarif biaya operasional hanya memakai jenis biaya, rute opsional dan ukuran opsional tanpa klasifikasi kepemilikan.');
  }else fail(!fields.rateType&&!fields.vehicleNumber,'Jenis angkutan hanya untuk biaya operasional; kendaraan tidak digunakan pada harga layanan.');
  fields.ownershipType = data.ownershipType == null || data.ownershipType === '' ? null : choice(data.ownershipType, ['OWN','VENDOR'], 'Ownership');
  for (const [key, model] of [['routeId','route'], ['operatingCostTypeId','operatingCostType']]) {
    fields[key] = text(data[key], key, 100, true);
    if (fields[key]) {
      const master = await tx[model].findUnique({ where: { id: fields[key] } });
      fail(master, 'Unknown ' + key);
      fail(master.isActive || (current[key] === fields[key] && !fields.enabled), 'Select an active ' + key);
    }
  }
  let result;
  if (id) {
    const changed = await tx.jptTariff.updateMany({where:{id,version:body.version},data:{...fields,version:{increment:1}}});
    fail(changed.count === 1, 'Tarif berubah. Muat ulang sebelum menyimpan.', 409);
    result = await tx.jptTariff.findUnique({where:{id}});
  } else result = await tx.jptTariff.create({data:fields});
  await audit(tx,user,id?'JPT_TARIFF_UPDATED':'JPT_TARIFF_CREATED','JptTariff',result.id,{before:current,after:fields});
  return result;
}
async function createOperatingEntry(tx, user, body) {
  fail(['ADMIN','SUPER_ADMIN'].includes(user.role), 'Administrator required', 403);
  const catalogs = require('./transportCatalogs');
  fail(body.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
  catalogs.allowed(body, ['name','category','operatingCostTypeId','rateType','unit','unitPrice','size','routeId','routeOrigin','routeDestination','vehicleNumber','effectiveFrom','effectiveTo','enabled']);
  const { name: rawName, ...data } = body;
  const name = text(rawName, 'Name', 200);
  choice(data.category, ['OPERATING_COST'], 'Category');
  if (data.category === 'OPERATING_COST') {
    choice(data.unit, ['BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED'], 'Unit');
    const masterId = text(data.operatingCostTypeId, 'operatingCostTypeId', 100, true);
    const matches = masterId ? [await tx.operatingCostType.findUnique({where:{id:masterId}})].filter(Boolean) : (await tx.operatingCostType.findMany()).filter(row=>row.isActive && row.name.trim().toLowerCase() === name.toLowerCase());
    fail(!masterId || matches.length === 1, 'Unknown operatingCostTypeId');
    fail(matches.length <= 1, 'Ambiguous operating cost name; select an explicit active master.', 409);
    fail(!matches.length || matches[0].isActive, 'Select an active operatingCostTypeId');
    const master = matches[0] || await catalogs.save(tx, user, 'costs', null, {code:'TYPE-' + randomUUID().replaceAll('-', '').toUpperCase(), name, defaultUnit:data.unit, isActive:true});
    data.operatingCostTypeId = master.id;
    if (data.unitPrice == null || data.unitPrice === '') return master;
  }
  const prefix = 'COST-';
  return save(tx, user, null, {...data, code:prefix + randomUUID().replaceAll('-', '').toUpperCase(), description:name, currency:'IDR', vatIncluded:false, confirmationRequired:false, enabled:data.enabled === undefined ? true : data.enabled});
}
async function saveCostEntry(tx, user, kind, id, body) {
  try { return await writeCostEntry(tx, user, kind, id, body); }
  catch (error) {
    if (['P2003','P2014'].includes(error.code)) fail(false, 'Cost entry masih digunakan oleh relasi lain.', 409);
    throw error;
  }
}
async function writeCostEntry(tx, user, kind, id, body) {
  fail(['ADMIN','SUPER_ADMIN'].includes(user.role), 'Administrator required', 403);
  fail(body.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
  require('./transportCatalogs').allowed(body, ['name','category','rateType','unitPrice', ...(id ? ['version'] : [])]);
  let current;
  if (id) {
    choice(kind, ['type','rate'], 'Cost entry kind');
    current = await tx[kind === 'type' ? 'operatingCostType' : 'jptTariff'].findUnique({where:{id}});
    fail(current, 'Cost entry not found', 404);
    fail(current.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
    fail(typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0, 'Version is required');
    fail(body.version === current.version, 'Cost entry berubah. Muat ulang sebelum menyimpan.', 409);
    fail(body.category === (kind === 'type' ? 'OPERATING_COST' : current.category), 'Kategori biaya yang tersimpan tidak dapat diubah.', 422);
  }
  const name = text(body.name, 'Name', 200);
  choice(body.category, ['OPERATING_COST'], 'Category');
  const rateType = body.rateType == null || body.rateType === '' ? null : choice(body.rateType, ['RB','RK','RBS','TONASE'], 'Rate type');
  const blank = body.unitPrice == null || body.unitPrice === '';
  if (!blank) fail(decimal(body.unitPrice).gt(0), 'Harga biaya harus positif.');
  if (id && kind === 'rate') {
    fail(current.category === 'OPERATING_COST', 'Only operating costs can use cost entry.', 422);
    fail(!blank, 'Harga tarif tersimpan tidak dapat dikosongkan; hapus baris bila tidak diperlukan.', 422);


    const fields = {description:name, rateType, unitPrice:decimal(body.unitPrice)};
    const calculationChanged = rateType !== (current.rateType || null);
    if (calculationChanged) fields.unit = rateType === 'TONASE' ? 'TON' : rateType ? 'RIT' : 'FIXED';
    // Revalidate any new calculation basis and every enabled rate before mutation.
    // Disabled, unchanged legacy scopes remain read-only metadata on ordinary edits.
    if (calculationChanged || current.enabled) {
      fail(!current.confirmationRequired || !current.enabled, 'Unconfirmed tariffs must remain disabled');
      choice(fields.unit || current.unit, ['CONTAINER','BL','RIT','TON','DAY','DOCUMENT','FIXED'], 'Unit');
      fail(!current.ownershipType && !current.vehicleNumber && !current.routeOrigin && !current.routeDestination && !current.carrierName, 'Tarif biaya operasional hanya memakai jenis biaya, rute opsional dan ukuran opsional tanpa klasifikasi kepemilikan.');
      const calendar = value => require('./registerFields').calendarDate(value instanceof Date ? value.toISOString() : value);
      const effectiveFrom = date(calendar(current.effectiveFrom), true), effectiveTo = date(calendar(current.effectiveTo), true);
      fail(!effectiveFrom || !effectiveTo || effectiveFrom <= effectiveTo, 'Effective end must follow start');
      fail(!effectiveTo || effectiveFrom, 'Effective end requires a start date.');
      if (rateType) fail((fields.unit || current.unit) === (rateType === 'TONASE' ? 'TON' : 'RIT') && effectiveFrom, 'Isi jenis angkutan, satuan RIT/TON yang sesuai, harga positif dan tanggal mulai.');
      fail(current.operatingCostTypeId, 'Pilih jenis biaya operasional aktif.');
      for (const [key, model] of [['operatingCostTypeId','operatingCostType'], ['routeId','route']]) {
        if (!current[key]) continue;
        const master = await tx[model].findUnique({where:{id:current[key]}});
        fail(master, 'Unknown ' + key);
        fail(master.isActive || !current.enabled, 'Select an active ' + key);
      }
    }
    const changed = await tx.jptTariff.updateMany({where:{id,version:body.version},data:{...fields,version:{increment:1}}});
    fail(changed.count === 1, 'Cost entry berubah. Muat ulang sebelum menyimpan.', 409);
    const result = await tx.jptTariff.findUnique({where:{id}});
    await audit(tx,user,'JPT_TARIFF_UPDATED','JptTariff',id,{before:current,after:result});
    return result;
  }
  if (id && kind === 'type') {
    const changed = await tx.operatingCostType.updateMany({where:{id,version:body.version},data:{name,rateType,version:{increment:1}}});
    fail(changed.count === 1, 'Cost entry berubah. Muat ulang sebelum menyimpan.', 409);
    const master = await tx.operatingCostType.findUnique({where:{id}});
    await audit(tx,user,'TRANSPORT_CATALOG_UPDATED','operatingCostType',id,{before:current,after:master});
    if (blank) return master;
    return createOperatingEntry(tx, user, {name, category:'OPERATING_COST', operatingCostTypeId:id, rateType, unit:rateType==='TONASE'?'TON':rateType?'RIT':'FIXED', unitPrice:body.unitPrice, ...(rateType?{effectiveFrom:new Date().toISOString().slice(0,10)}:{})});
  }

  const matches = (await tx.operatingCostType.findMany()).filter(row=>row.isActive && row.name.trim().toLowerCase()===name.toLowerCase());
  fail(matches.length <= 1, 'Ambiguous operating cost name; select an explicit master.', 409);
  let master = matches[0];
  if (!master) {
    master = await tx.operatingCostType.create({data:{code:'TYPE-' + randomUUID().replaceAll('-', '').toUpperCase(), name, defaultUnit:'FIXED', rateType, isActive:true}});
    await audit(tx,user,'TRANSPORT_CATALOG_CREATED','operatingCostType',master.id,{after:master});
  }
  if (blank) return master;
  return createOperatingEntry(tx, user, {name, category:body.category, operatingCostTypeId:master.id, rateType, unit:rateType==='TONASE'?'TON':rateType?'RIT':'FIXED', unitPrice:body.unitPrice, ...(rateType?{effectiveFrom:new Date().toISOString().slice(0,10)}:{})});
}
async function deleteCostEntry(tx, user, kind, id, body) {
  fail(['ADMIN','SUPER_ADMIN'].includes(user.role), 'Administrator required', 403);
  require('./transportCatalogs').allowed(body, ['version']);
  choice(kind, ['type','rate'], 'Cost entry kind');
  fail(typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0, 'Version is required');
  const model = tx[kind === 'type' ? 'operatingCostType' : 'jptTariff'];
  const current = await model.findUnique({where:{id}});
  fail(current, 'Cost entry not found', 404);
  fail(current.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
  fail(current.version === body.version, 'Cost entry berubah. Muat ulang sebelum menghapus.', 409);
  if (kind === 'rate') fail(current.category === 'OPERATING_COST', 'Only operating costs can be deleted here.', 422);
  if (kind === 'type') fail(await tx.jptTariff.count({where:{operatingCostTypeId:id}}) === 0, 'Jenis biaya masih memiliki tarif terkait.', 409);
  let removedMasterId;
  try {
    const changed = await model.deleteMany({where:{id,version:body.version}});
    fail(changed.count === 1, 'Cost entry berubah. Muat ulang sebelum menghapus.', 409);
    if (kind === 'rate' && current.category === 'OPERATING_COST' && current.operatingCostTypeId && await tx.jptTariff.count({where:{operatingCostTypeId:current.operatingCostTypeId}}) === 0) {
      const master = await tx.operatingCostType.findUnique({where:{id:current.operatingCostTypeId}});
      if (master) {
        const removed = await tx.operatingCostType.deleteMany({where:{id:master.id,version:master.version}});
        fail(removed.count === 1, 'Jenis biaya berubah. Muat ulang sebelum menghapus.', 409);
        removedMasterId = master.id;
      }
    }
  } catch (error) {
    if (['P2003','P2014'].includes(error.code)) fail(false, 'Cost entry masih digunakan oleh relasi lain.', 409);
    throw error;
  }
  await audit(tx,user,'COST_ENTRY_DELETED',kind === 'type' ? 'operatingCostType' : 'JptTariff',id,{kind,...(removedMasterId?{removedMasterId}:{})});
  return {id,kind,deleted:true};
}
async function remove(tx, user, id, body) {
  fail(['ADMIN','SUPER_ADMIN'].includes(user.role), 'Administrator required', 403);
  require('./transportCatalogs').allowed(body, ['version']);
  fail(typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0, 'Version is required');
  const current = await tx.jptTariff.findUnique({where:{id}});
  fail(current, 'Tariff not found', 404);
  fail(current.category !== 'DRIVER_BON', 'Driver wage catalog mutations are retired.', 410);
  fail(body.version === current.version, 'Tarif berubah. Muat ulang sebelum menghapus.', 409);
  if (current.category === 'OPERATING_COST') return deactivateOperatingCost(tx, user, current, body.version);
  // Shipping masters own only their row. Historical JSON snapshots/text IDs are
  // not foreign keys; never rewrite them or delete the linked Route/cost master.
  try {
    const changed = await tx.jptTariff.deleteMany({where:{id,version:body.version}});
    fail(changed.count === 1, 'Tarif berubah. Muat ulang sebelum menghapus.', 409);
  } catch (error) {
    if (['P2003','P2014'].includes(error.code)) fail(false, 'Tarif masih digunakan oleh relasi lain.', 409);
    throw error;
  }
  await audit(tx,user,'JPT_TARIFF_DELETED','JptTariff',id);
  return {id,deleted:true};
}
// Preserve the generic legacy cost endpoint; /cost-entry owns cost hard deletion.
async function deactivateOperatingCost(tx, user, current, version) {
  const {id} = current;
  const before = {...current};
  const changed = await tx.jptTariff.updateMany({where:{id,version},data:{enabled:false,confirmationRequired:false,version:{increment:1}}});
  fail(changed.count === 1, 'Tarif berubah. Muat ulang sebelum menyimpan.', 409);
  const result = await tx.jptTariff.findUnique({where:{id}});
  await audit(tx,user,'JPT_TARIFF_DEACTIVATED','JptTariff',id,{before,after:result});
  return result;
}
const NOTICE = 'Select package inclusions explicitly to avoid double charges.';
function estimate(bill, tariffs, tariffIds) {
  fail(Array.isArray(tariffIds) && tariffIds.length > 0 && tariffIds.length <= 100 && tariffIds.every(id=>typeof id==='string'), 'Select between 1 and 100 tariffs');
  fail(new Set(tariffIds).size === tariffIds.length, 'Select distinct tariffs');
  const now = new Date();
  const lines = tariffIds.map(id => {
    const tariff = tariffs.find(row => row.id === id);
    fail(tariff, 'Unknown tariff selected');
    const shippingRouteWage = tariff.category === 'OTHER' && ['RB','RK','RBS','TONASE'].includes(tariff.cargoType);
    fail(!shippingRouteWage&&!['DRIVER_BON','OPERATING_COST'].includes(tariff.category)&&['BL','CONTAINER'].includes(tariff.unit),'Tarif sopir dan biaya operasional bukan harga layanan tagihan B/L.');
    fail(!tariff.routeId || tariff.routeId === bill.routeId, 'Selected tariff does not match the route');
    fail(!tariff.ownershipType || tariff.ownershipType === bill.ownershipType, 'Selected tariff does not match ownership');
    fail(tariff.enabled, 'Selected tariff is disabled');
    fail(!tariff.confirmationRequired, 'Selected tariff requires confirmation');
    fail((!tariff.effectiveFrom || new Date(tariff.effectiveFrom)<=now) && (!tariff.effectiveTo || new Date(tariff.effectiveTo)>=now), 'Selected tariff is outside its effective dates');
    fail(!tariff.carrierName || tariff.carrierName.trim().toLowerCase() === (bill.carrierName||'').trim().toLowerCase(), 'Selected tariff does not match the BL carrier');
    const containers=bill.containers||[];const manual=bill.register?.[`quantity${tariff.size}`]??bill.registerData?.register?.[`quantity${tariff.size}`];
    const quantity = tariff.unit === 'BL' ? 1 : containers.some(row=>row.size) ? containers.filter(row => !tariff.size || row.size === tariff.size).length : tariff.size ? Number(manual||0) : ['20','21','40'].reduce((sum,size)=>sum+Number((bill.register?.[`quantity${size}`]??bill.registerData?.register?.[`quantity${size}`])||0),0);
    fail(quantity > 0, 'No matching containers for selected tariff; unknown size and size 21 never borrow size 20');
    const unitPrice = money(tariff.unitPrice).toFixed(2);
    return { tariffId:id, description:tariff.description, unit:tariff.unit, quantity, unitPrice, amount:money(unitPrice).mul(quantity).toFixed(2), vatIncluded:false, vatRate:null };
  });
  return { lines, total:sum(lines,row=>row.amount).toFixed(2), currency:'IDR', warnings:['Calculation uses explicit container details when available; otherwise it uses the recorded 20/21/40 book quantities.',NOTICE] };
}
module.exports = { estimate, save, createOperatingEntry, saveCostEntry, deleteCostEntry, remove, NOTICE };
