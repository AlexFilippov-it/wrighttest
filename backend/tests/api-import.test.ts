import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCurl,parsePostman,parseOpenApi} from '../src/services/api-import';
import {StepSchema} from '../src/schemas/test.schema';
const secret='SYNTHETIC_DO_NOT_RETAIN_7da33';
const text=(v:unknown)=>JSON.stringify(v);
test('cURL pure lexer preserves quoting, repeated query, decoded form, implicit POST; credentials are references',()=>{
 const [op]=parseCurl(`curl 'https://fixture.example.test/products?q=a%20b&q=c&token=${secret}' -H 'Authorization: Bearer ${secret}' -H 'Content-Type: application/json' --data-raw '{"id":42,"password":"${secret}"}'`);
 assert.equal(op.method,'POST');assert.equal(op.url,'https://fixture.example.test/products');assert.deepEqual(op.queryParams?.slice(0,2).map(p=>p.value),['a b','c']);assert.equal(op.auth?.type,'bearer');assert.ok(!text(op).includes(secret));assert.equal(JSON.parse(op.body?.value??'').id,42);assert.equal(op.status,'NEEDS_CONFIGURATION');
 const [get]=parseCurl("curl -G 'https://fixture.example.test/a?q=1' --data-urlencode 'q=hello world' --data-urlencode 'q=plus+value'");assert.equal(get.method,'GET');assert.deepEqual(get.queryParams?.map(p=>p.value),['1','hello world','plus+value']);assert.equal(get.status,'READY');
 const [form]=parseCurl("curl 'https://fixture.example.test/a' -d 'x=one&x=two' --data-urlencode 'q=hello world'");assert.equal(form.body?.type,'form-urlencoded');assert.deepEqual(form.body?.fields?.map(f=>f.value),['one','two','hello world']);
 const [basic]=parseCurl(`curl 'https://fixture.example.test' -u 'user:${secret}'`);assert.equal(basic.auth?.type,'basic');assert.ok(!text(basic).includes(secret));
});
test('cURL rejects shell, substitution, @files, multiple commands/URLs and unsupported flags',()=>{
 for(const source of ['curl https://a.test | cat','curl "https://a.test/$(uname)"','curl https://a.test;echo x','curl https://a.test -d @/tmp/x','curl https://a.test --data-urlencode a@file','curl https://a.test --config file','curl https://a.test --location','curl https://a.test https://b.test','curl https://a.test\necho x','curl https://a.test -H @file'])assert.throws(()=>parseCurl(source));
 const [op]=parseCurl('curl https://user:password@fixture.example.test/');assert.equal(op.status,'UNSUPPORTED');assert.ok(!text(op).includes('user:password'));
});
test('Postman nested order, inherited authentication, variable scoping, disabled fields, script diagnostics',()=>{
 const source={info:{schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},variable:[{key:'baseUrl',value:'https://example.test'},{key:'token',value:secret,type:'secret'}],auth:{type:'bearer',bearer:[{key:'token',value:'{{token}}'}]},item:[{name:'folder',variable:[{key:'id',value:'42'}],item:[{request:{method:'GET',url:{raw:'{{baseUrl}}/products?id={{id}}',query:[{key:'id',value:'{{id}}'},{key:'disabled',value:secret,disabled:true}]}}},{request:{method:'POST',url:'{{baseUrl}}/orders',auth:{type:'noauth'},body:{mode:'raw',options:{raw:{language:'json'}},raw:`{"id":"{{id}}","password":"${secret}"}`}}}]},{event:[{listen:'prerequest',script:{exec:[secret]}}],request:{method:'GET',url:'{{baseUrl}}/unsupported'}}]};
 const ops=parsePostman(text(source));assert.deepEqual(ops.map(o=>o.method),['GET','POST','GET']);assert.equal(ops[0].auth?.type,'bearer');assert.equal(ops[1].auth?.type,'none');assert.equal(ops[0].queryParams?.length,1);assert.equal(ops[0].queryParams?.[0].value,JSON.parse(ops[1].body?.value??'').id);assert.equal(ops[2].status,'UNSUPPORTED');assert.ok(ops[2].diagnostics.includes('POSTMAN_SCRIPTS_NOT_EXECUTED'));assert.ok(!text(ops).includes(secret));
});
const oas30=`openapi: 3.0.3
servers:
  - url: https://fixture.example.test
paths:
  /products/{id}:
    get:
      parameters:
        - name: id
          in: path
          required: true
          schema: {type: string}
      responses:
        '200':
          description: product
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Product'
        '404': {description: missing}
components:
  schemas:
    Product:
      type: object
      required: [name, price]
      properties:
        name: {type: string, nullable: true}
        price: {type: number, minimum: 0}
`;
test('OpenAPI 3.0 YAML/3.1 JSON local refs and exact declared statuses, nullable conversion, no implicit 2xx',()=>{
 const [op]=parseOpenApi(oas30);assert.equal(op.url,'https://fixture.example.test/products/{{ID}}');assert.deepEqual(op.declaredResponses.map(r=>r.status),[200,404]);const r=op.declaredResponses[0];assert.equal(r.dialect,'draft-07');assert.equal(r.supported,true);assert.deepEqual((r.schema?.properties as any).name.type,['string','null']);
 const [v31]=parseOpenApi(text({openapi:'3.1.0',servers:[{url:'https://fixture.example.test'}],paths:{'/products':{get:{responses:{'200':{content:{'application/json':{schema:{$ref:'#/components/schemas/P'}}}}}}}},components:{schemas:{P:{type:'object',properties:{price:{type:'number'}},required:['price']}}}}));assert.equal(v31.declaredResponses[0].dialect,'2020-12');assert.ok(v31.declaredResponses[0].supported);
 assert.equal(StepSchema.safeParse({action:'httpRequest',http:{method:'GET',url:v31.url,assertions:[{type:'statusEquals',expected:200},{type:'jsonSchema',schema:v31.declaredResponses[0].schema,dialect:'2020-12'}],followRedirects:false}}).success,true);
});
test('OpenAPI rejects external refs, YAML alias/tag, oversize and unsupported schema without permissive substitution',()=>{
 assert.throws(()=>parseOpenApi(oas30.replace('#/components/schemas/Product','https://fixture.example.test/schema')));
 assert.throws(()=>parseOpenApi(oas30+'\nx: &alias [1,2]\ny: *alias\n'));
 assert.throws(()=>parseOpenApi(oas30+'\nx: !custom value\n'));
 assert.throws(()=>parseOpenApi('x'.repeat(524289)));
 const [op]=parseOpenApi(oas30.replace('price: {type: number, minimum: 0}','price: {type: string, format: custom_unknown}'));assert.equal(op.declaredResponses[0].supported,false);assert.equal(op.declaredResponses[0].schema,undefined);
});

test('OpenAPI stored path metadata and selected media never retain recognized path credentials or guess a schema',()=>{
 const token='sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';const [op]=parseOpenApi(oas30.replace('/products/{id}:','/products/'+token+'/{id}:'));assert.ok(!text(op).includes(token));assert.ok(op.openApiPath?.includes('PATH_SECRET_'));
 const doc={openapi:'3.1.0',servers:[{url:'https://fixture.example.test'}],paths:{'/a':{get:{responses:{'200':{content:{'application/json':{schema:{type:'string'}},'application/problem+json':{schema:{type:'object'}}}}}}}}};const [ambig]=parseOpenApi(text(doc));assert.equal(ambig.declaredResponses[0].supported,false);assert.equal(ambig.declaredResponses[0].schema,undefined);
});
