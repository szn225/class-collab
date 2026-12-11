function isPointsShortfall(error){
 return ['BALANCE','LOTTERY_BALANCE','SCREEN_THEME_BALANCE'].includes(error?.code)
}

function showPointsSupport(page,{price,balance,host=false}={}){
 page.setData({pointsNotice:{
  host,
  ...(Number.isFinite(price)?{price}:{}),
  ...(Number.isFinite(balance)?{balance}:{})
 }})
}

module.exports={isPointsShortfall,showPointsSupport}
