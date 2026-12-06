import test from 'node:test';
import assert from 'node:assert/strict';
import {translate} from './translations.mjs';

test('vessel Packing List selection guidance is translated without losing unknown-data meaning',()=>{
 const labels={
  'Kelola PL':'Manage PL',
  'Unduh PDF':'Download PDF',
  'Muat ulang':'Reload',
  'Rekapan biaya':'Cost recap',
  'Tidak ada B/L dengan kontainer ini.':'No B/L matches this container.',
  'B/L tidak tersedia pada pengiriman ini.':'This B/L is not available in this shipment.',
  'Lengkapi nomor B/L':'Complete the B/L number',
  'Lengkapi nomor kontainer':'Complete the container number',
  'Packing List harus memuat semua B/L aktif. Perbaiki data berikut sebelum melanjutkan.':'The Packing List must include every active B/L. Correct the following data before continuing.'
 };
 for(const [id,en] of Object.entries(labels)){
  assert.equal(translate('id',id),id);
  assert.equal(translate('en',id),en);
 }
});
