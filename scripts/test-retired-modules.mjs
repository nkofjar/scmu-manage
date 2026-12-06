import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {localPage,detailModule} from '../frontend/src/components/Layout/navigation.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const retired=['driver-trips','billing-tax','approvals','partners','vessels','goods-types'];
test('unmounted tariff estimator is removed rather than retained as a second revenue workflow',()=>{
 assert.equal(existsSync(new URL('../frontend/src/pages/BL/TariffEstimator.jsx',import.meta.url)),false);
});
test('retired modules have no sidebar entries, mounted pages or return destinations',()=>{
 const sidebar=read('frontend/src/components/Layout/Sidebar.jsx'),app=read('frontend/src/App.jsx');
 for(const name of retired){
  assert(!sidebar.includes("to: '/"+name+"'"),name+' sidebar entry');
  assert(!new RegExp('path="'+name+'(?:["/])').test(app),name+' mounted route');
  assert.equal(localPage('/'+name),false,name+' return route');
 }
 assert.equal(detailModule('/vessels/example'),null);
 for(const name of ['bl-register','packing-lists','fleet-drivers','shipping-routes','operating-costs','users','settings'])assert(localPage('/'+name),name+' retained');
 for(const name of ['BillingTax','DirectorApprovals','DriverTrips','GoodsTypes','CompanyList','Vessels'])assert(!new RegExp('import\\s+'+name+'\\b').test(app),name+' obsolete import');
 const layout=read('frontend/src/components/Layout/Layout.jsx');assert(!layout.includes('ApprovalToast'),'global approval UI removed');
});
test('retired reporting and approval APIs are not mounted; shared identity APIs remain',()=>{
 const server=read('backend/server.js'),operations=read('backend/src/routes/operations.js');
 for(const path of ['/api/approvals','/api/driver-trips'])assert(!server.includes("app.use('"+path+"'"),path+' removed');
 assert(!operations.includes("router.get('/billing'"),'tax overview removed');
 for(const path of ['/api/bl-register','/api/journeys','/api/fleet','/api/drivers','/api/vessels','/api/companies','/api/goods','/api/jpt-tariffs'])assert(server.includes("app.use('"+path+"'"),path+' still supports retained workflow');
});
