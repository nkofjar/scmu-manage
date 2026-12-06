const test=require('node:test');const assert=require('node:assert/strict');const express=require('express');
test('staff routers enforce auth, deny non-admin tariff edits and reject invalid register input as JSON',async()=>{
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-role'])req.user={id:'staff',role:req.headers['x-test-role']};next()});
 app.use('/api/bl-register',require('../src/routes/blRegister'));app.use('/api/jpt-tariffs',require('../src/routes/jptTariffs'));
 app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
 const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));const root=`http://127.0.0.1:${server.address().port}`;
 try {
 for(const [url,method,role,body,status] of [['/api/bl-register','GET',null,null,401],['/api/bl-register/id','DELETE',null,{},401],['/api/bl-register/id','DELETE','CUSTOMER',{},403],['/api/bl-register/id/restore','POST','CUSTOMER',{},403],['/api/bl-register/id/driver-bons','POST',null,{},401],['/api/bl-register/id/driver-bons','POST','CUSTOMER',{},403],['/api/jpt-tariffs','GET','CUSTOMER',null,403],['/api/jpt-tariffs/id','PUT','OPERATOR',{unitPrice:'1'},403],['/api/bl-register','POST','ADMIN',{containers:'invalid'},422]]) {
 const response=await fetch(root+url,{method,headers:{'Content-Type':'application/json',...(role?{'x-test-role':role}:{})},body:body?JSON.stringify(body):undefined});assert.equal(response.status,status);assert.equal(typeof (await response.json()).message,'string');
 }
 }finally {await new Promise(resolve=>server.close(resolve));}
});
