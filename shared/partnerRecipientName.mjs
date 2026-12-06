// Display only: never use this projection to replace the editable source value.
export function partnerRecipientName(value){
 const source=typeof value==='string'?value.trim():'';
 const marker=/(?:^|\s)(?:JL(?:N|AN)?\.?|JALAN|ALAMAT|DIANTAR|DIKIRIM|KIRIM|ANTAR|TELP?\.?|TELEPON|HP\.?|NO\.?\s*(?:HP|TELP|TELEPON)|WA|WHATSAPP)(?=\s|:|\.|$)/i.exec(source);
 if(!marker)return source;
 const name=source.slice(0,marker.index).replace(/\s*[-–—,:;]+\s*$/,'').trim();
 return name||source;
}
