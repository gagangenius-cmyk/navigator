import { NextRequest, NextResponse } from 'next/server'
import { verifyToken } from '@/lib/auth'
import { endSession, logEvent, requestMeta, sessionIdOf } from '@/lib/userActivity'

export async function POST(request: NextRequest) {
  try {
    // End the session on the server too, so a copy of the cookie stops working.
    const token = request.cookies.get('auth-token')?.value
      || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
    const user = token ? verifyToken(token) : null
    if (user) {
      try {
        await endSession(sessionIdOf(user), user.id, 'logout', user.id)
        await logEvent({ employeeId: user.id, event: 'logout', sessionId: sessionIdOf(user), ip: requestMeta(request.headers).ip })
      } catch (error) {
        console.error('Logout could not be recorded:', error)
      }
    }

    const response = NextResponse.json({
      message: 'Logout successful'
    })

    // Clear the auth token cookie
    response.cookies.set('auth-token', '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 0
    })

    return response
  } catch (error) {
    console.error('Logout error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
