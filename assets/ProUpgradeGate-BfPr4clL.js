import{k as a,r as x,n as u,j as e,C as p,af as l,B as m,t as h,aB as c}from"./index-Defxvaaq.js";/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const k=a("ArrowDownRight",[["path",{d:"m7 7 10 10",key:"1fmybs"}],["path",{d:"M17 7v10H7",key:"6fjiku"}]]);/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const i=a("Lightbulb",[["path",{d:"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5",key:"1gvzjb"}],["path",{d:"M9 18h6",key:"x1upvd"}],["path",{d:"M10 22h4",key:"ceow96"}]]);/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const j=a("UserCheck",[["path",{d:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",key:"1yyitq"}],["circle",{cx:"9",cy:"7",r:"4",key:"nufk8"}],["polyline",{points:"16 11 18 13 22 9",key:"1pwet4"}]]);function b({clinic:s,featureName:r,description:o}){const[n,t]=x.useState(!1),d=u();return e.jsxs("div",{className:"max-w-2xl mx-auto py-10 px-4",children:[e.jsxs(p,{className:"rounded-3xl p-8 text-center space-y-5",children:[e.jsx("div",{className:"w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto",children:e.jsx(l,{className:"w-7 h-7"})}),e.jsxs("div",{className:"space-y-2",children:[e.jsxs("h2",{className:"text-xl font-black text-foreground",children:[r," — Pro Feature"]}),e.jsx("p",{className:"text-xs sm:text-sm text-muted-foreground max-w-md mx-auto",children:o})]}),e.jsxs(m,{onClick:()=>t(!0),className:"rounded-xl font-bold gap-2",children:[e.jsx(h,{className:"w-4 h-4"}),"Upgrade to Pro Hospital Plan"]})]}),e.jsx(c,{open:n,onOpenChange:t,clinicId:s==null?void 0:s.id,clinicName:s==null?void 0:s.name,currentPlan:s==null?void 0:s.subscription_plan,onActivated:()=>d.invalidateQueries({queryKey:["clinic"]})})]})}export{k as A,i as L,b as P,j as U};
