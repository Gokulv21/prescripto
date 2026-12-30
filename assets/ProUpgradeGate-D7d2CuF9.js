import{k as t,r as x,o as u,j as e,b as m,ap as p,B as l,ar as h,b8 as c}from"./index-DswtC6ub.js";/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const j=t("ArrowDownRight",[["path",{d:"m7 7 10 10",key:"1fmybs"}],["path",{d:"M17 7v10H7",key:"6fjiku"}]]);/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const y=t("Lightbulb",[["path",{d:"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5",key:"1gvzjb"}],["path",{d:"M9 18h6",key:"x1upvd"}],["path",{d:"M10 22h4",key:"ceow96"}]]);function g({clinic:s,featureName:r,description:o}){const[d,a]=x.useState(!1),n=u();return e.jsxs("div",{className:"max-w-2xl mx-auto py-10 px-4",children:[e.jsxs(m,{className:"rounded-3xl p-8 text-center space-y-5",children:[e.jsx("div",{className:"w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto",children:e.jsx(p,{className:"w-7 h-7"})}),e.jsxs("div",{className:"space-y-2",children:[e.jsxs("h2",{className:"text-xl font-black text-foreground",children:[r," — Pro Feature"]}),e.jsx("p",{className:"text-xs sm:text-sm text-muted-foreground max-w-md mx-auto",children:o})]}),e.jsxs(l,{onClick:()=>a(!0),className:"rounded-xl font-bold gap-2",children:[e.jsx(h,{className:"w-4 h-4"}),"Upgrade to Pro Hospital Plan"]})]}),e.jsx(c,{open:d,onOpenChange:a,clinicId:s==null?void 0:s.id,clinicName:s==null?void 0:s.name,currentPlan:s==null?void 0:s.subscription_plan,onActivated:()=>n.invalidateQueries({queryKey:["clinic"]})})]})}export{j as A,y as L,g as P};
