import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { RoutePolicyGuard, EndpointPolicy } from './route-policy.guard';
import { AuthGuard } from '../auth/auth.guard';
describe('RoutePolicyGuard', () => {
  const guard=new RoutePolicyGuard(new Reflector());
  function context(handler: () => void, controller: new () => object = class {}) {
    return {getHandler:()=>handler,getClass:()=>controller} as never;
  }
  it('denies unclassified endpoints',()=>{
    expect(()=>guard.canActivate(context(()=>{}))).toThrow(ForbiddenException);
  });
  it('allows endpoints covered by an authentication guard',()=>{
    const handler=()=>{};
    Reflect.defineMetadata(GUARDS_METADATA,[AuthGuard],handler);
    expect(guard.canActivate(context(handler))).toBe(true);
  });
  it('allows deliberately public endpoints',()=>{
    class Controller {}
    EndpointPolicy('public')(Controller);
    expect(guard.canActivate(context(()=>{},Controller))).toBe(true);
  });
  it('does not treat throttling as authentication',()=>{
    const handler=()=>{};
    Reflect.defineMetadata(GUARDS_METADATA,[class LoginThrottleGuard {}],handler);
    expect(()=>guard.canActivate(context(handler))).toThrow(ForbiddenException);
  });
});
