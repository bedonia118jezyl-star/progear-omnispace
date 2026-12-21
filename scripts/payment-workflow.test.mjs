import assert from 'node:assert/strict';
import test from 'node:test';
import { fulfillmentAllowed, prepaid, paymentStage } from '../src/lib/checkout-payment.ts';

for(const payment_method of ['E-wallet','Card','Bank Transfer','QR Payment','Over-the-Counter']){
  test(payment_method+' waits for settlement',()=>{
    const pending={payment_method,status:'Pending',payment_status:'Unpaid',fulfillment_method:'Delivery'};
    assert.ok(prepaid(payment_method));
    assert.equal(fulfillmentAllowed(pending),false);
    assert.equal(paymentStage(pending,'Pending',false),'Awaiting payment');
    assert.equal(paymentStage(pending,'Pending',true),'Deadline passed');
    assert.equal(paymentStage(pending,'Successful',false),'Check payment status');
    for(const state of ['Expired','Failed']){
      const cancelled={...pending,status:'Cancelled'};
      assert.equal(paymentStage(cancelled,state,true),state);
      assert.equal(fulfillmentAllowed(cancelled),false);
    }
    const paid={...pending,status:'Confirmed',payment_status:'Paid'};
    assert.equal(paymentStage(paid,'Successful',false),'Confirmed');
    assert.equal(fulfillmentAllowed(paid),true);
  });
}
test('cash collection and COD preserve compatibility',()=>{
  for(const payment_method of ['Cash','COD']){
    assert.equal(prepaid(payment_method),false);
    for(const fulfillment_method of ['Click & Collect','Delivery']){
      assert.equal(fulfillmentAllowed({payment_method,fulfillment_method,status:'Pending',payment_status:'Unpaid'}),
        (payment_method==='Cash')===(fulfillment_method==='Click & Collect'));
    }
  }
});
