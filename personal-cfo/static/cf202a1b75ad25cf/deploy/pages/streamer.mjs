// Signed-out visitors only. Money in dollars except history, ledger and calendar (cents).
import { fictionalInputs, fictionalMasterData, demoDecisions } from './fixtures.mjs';
const accounts = [
  ['A01','Studio checking',450000], ['A02','Tax reserve',850000],
  ['A03','Production runway',700000], ['A04','Index portfolio',14000000],
  ['A05','Hillside home & broadcast studio',5000000], ['L01','Studio mortgage',-1000000]
];
const closing = accounts.reduce((n,row)=>n+row[2],0);
const history = [0,190,445,380,730,1070,1290,1680,1530,2030,2280,2510,2800].map((gain,i)=>{
  const date = !i?'2025-12-31':i===12?'2026-12-13':new Date(Date.UTC(2026,i,0)).toISOString().slice(0,10);
  const saved=i*15000000;
  return [date,(closing-2800000+gain*1000)*100,saved,gain*100000-saved,0];
});
const december = [
  [1,'Live channel subscriptions',132000], [2,'Editing team',-28000],
  [3,'Season launch sponsorship',94000,'Match to the campaign contract'],
  [5,'Ad revenue share',44000], [6,'Tournament production',-35000,'Check vendor invoice'],
  [8,'Merchandise royalties',30000], [10,'Studio lighting',-13500,'Review equipment category'],
  [12,'Community giveaway',-7500]
].map(([day,description,amount,review])=>({date:'2026-12-'+String(day).padStart(2,'0'),description,legs:{studio_checking:amount*100},review}));
const calendar = [
  ['2026-12-15','Dividend',30000],['2026-12-16','Savings',-300000],
  ['2026-12-18','Broadcast crew',-45000],['2026-12-21','Card payment',-42000],
  ['2026-12-22','Brand deal',115000],['2026-12-28','Channel memberships',132000]
].map(([date,category,value])=>({date,category,amount:value*100}));
// Fictional tagging rules for the demo, the way Rocket Money rules tag real transactions.
const rules=[['Live channel subscriptions','Channel income'],['Ad revenue share','Channel income'],['Merchandise royalties','Channel income'],
  ['Editing team','Production team'],['Community giveaway','Community events']];
export const sample={accounts,history,december,calendar,rules,checking:45000000,floor:10000000,creator:'Clutch McBling'};
const inputs=structuredClone(fictionalInputs);
const costs=[['Studio utilities and insurance',12000],['Production team',45000],['Tour travel',14000],['Equipment',9000],['Channel marketing',11000],['Food and dining',6000],['Personal spending',10000],['Community events',13000]];
inputs.spending=costs.map(([name,amount])=>({...inputs.spending[0],name,amount}));
// Greeted by name (task #168). An invented streamer; every figure in this file is made up.
inputs.householdProfile={household:'McBling household',displayName:sample.creator,zone:'America/New_York',currency:'USD'};
Object.assign(inputs,{w2:250000,cash:2000000,properties:[],propertyCashPlans:[],contribution:50000,
  homePurchase:{purchasePrice:5000000,originalPrincipal:1500000},
  homeDebt:{balance:1000000,annualRate:0.048,payment:10000,payoffMonth:128},
  mortgageSavings:{balance:0,target:1000000,monthlyTransfer:20000,bonusDeposit:0,taxRefundDeposit:0}});
Object.assign(inputs.accounts[0],{name:'Index portfolio',balance:14000000,distribution:30000});
Object.assign(inputs.reserves[0],{name:'Production runway',balance:700000,target:780000});
const mortgage={balance:1000000,annualRate:0.048,fullPayment:10000,targetMonth:'2030-12'};
const income={salary:3000000,bonus:0,annualSavings:600000};
inputs.financialProfile={asOf:inputs.asOf,mortgage,cash:{total:2000000,financialFreedom:0},income,savingsInputs:{grossPay:4200000,rothPercent:6,matchPercent:3},
  payoff:{start:inputs.asOf,target:mortgage.targetMonth,remaining:1000000,salary:20000,rentalAnnual:0,bonusAnnual:0},
  investments:{ups:0,retirement:0,realEstateEquity:4000000,employerPlan:'Independent creator'},
  goals:{independenceAge:35,freeCashFlowAge:40,annualFreeCashFlow:2200000,annualProductiveIncome:1800000,wealthProjectionAge:65},rentals:[]};
const rows={position:accounts,employment:[['I01','Net streaming income',250000,3000000]],
  properties:[], 'rental-performance':[['No rental holdings',0]],
  mortgage:[['L01','Hillside studio',1000000,0.048,10000,'2030-12',6000,4000]],
  accounts:accounts.slice(0,4).map(([id,name])=>[id,name,'Liquid']),
  events:[['E01','Creator convention','2027-06',-85000]],
  ledger:[['T01','Studio lighting','Review equipment category']],
  goals:[['G01','Pay off studio','2030-12'],['G02','Fund a year off streaming','12 months of expenses']],
  rules:[['R01','Exclude speculative channel resale value.']]};
const masterData=structuredClone(fictionalMasterData);
for(const section of masterData.sections) if(rows[section.id])section.rows=rows[section.id];
const decisions=structuredClone(demoDecisions);
decisions.entries.lump.amount=500000;
export const scenario={inputs,masterData,decisions};
