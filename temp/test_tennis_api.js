const response = await fetch('https://orcasportsapi.com/wta/matches', {
  headers: {
    Authorization: 'orcasportsapi',
  },
})

const matches = await response.json()
console.log(matches)
