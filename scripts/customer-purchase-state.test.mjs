import test from 'node:test';
import assert from 'node:assert/strict';
import { availableQuantity, quantityIssue, mergeLines, merchandiseSubtotal, removePurchased, bagKey, pendingKey, applyConfirmedPurchase } from '../src/app/customer/purchase-state.ts';
const line=(id,quantity,price=199.95,available_quantity=10)=>({variant_id:id,quantity,product:{id:1},variant:{id,price,available:true,available_quantity}});
test('net available stock, missing quantities and invalid quantities fail safely',()=>{
  assert.equal(availableQuantity({id:1,price:1,available:true,stock_quantity:20}),null);
  assert.match(quantityIssue(line(1,1).variant,0),/whole-number/);
  assert.match(quantityIssue(line(1,1).variant,1.5),/whole-number/);
  assert.match(quantityIssue(line(1,1,10,2).variant,3),/Only 2/);
  assert.equal(quantityIssue(line(1,1,10,2).variant,2),'');
});
test('guest transfer merges only matching variants, never other identities',()=>{
  assert.notEqual(bagKey('guest'),bagKey('user:A'));
  assert.notEqual(bagKey('user:A'),bagKey('user:B'));
  assert.notEqual(pendingKey('user:A'),pendingKey('user:B'));
  assert.deepEqual(mergeLines([line(1,2),line(2,1)],[line(1,1),line(3,1)]).map(x=>[x.variant_id,x.quantity]),[[1,3],[2,1],[3,1]]);
});
test('selected purchases remove only their purchased quantities',()=>{
  assert.equal(merchandiseSubtotal([line(1,3),line(2,1,0.1)]),599.95);
  assert.deepEqual(removePurchased([line(1,3),line(2,2)],[line(1,2)]).map(x=>[x.variant_id,x.quantity]),[[1,1],[2,2]]);
  assert.deepEqual(removePurchased([line(1,1),line(2,2)],[line(1,1)]).map(x=>[x.variant_id,x.quantity]),[[2,2]]);
});

test('confirmation is idempotent on refresh and Buy Now preserves saved bag',()=>{
  const bag={lines:[line(1,3),line(2,2)],applied:[]};
  const selected=applyConfirmedPurchase(bag,[{variant_id:1,quantity:2}],'attempt-a','bag');
  assert.deepEqual(selected.lines.map(x=>[x.variant_id,x.quantity]),[[1,1],[2,2]]);
  assert.equal(applyConfirmedPurchase(selected,[{variant_id:1,quantity:2}],'attempt-a','bag'),selected);
  const buyNow=applyConfirmedPurchase(selected,[{variant_id:2,quantity:1}],'attempt-b','buy-now');
  assert.deepEqual(buyNow.lines,selected.lines);
  assert.deepEqual(buyNow.applied,['attempt-a','attempt-b']);
});
