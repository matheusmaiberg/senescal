import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })
import { getPayload } from 'payload'
import config from '../../backend/src/payload.config.ts'

console.log('Inicializando Payload...')
const payload = await getPayload({ config })
console.log('Payload inicializado!')
const users = await payload.find({ collection: 'users' })
console.log('Users:', users.docs.length)
